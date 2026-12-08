// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { runInAction } from "mobx";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BLUEPRINT_EMBED_CHANNEL, createBlueprintEmbedBridge } from "@/app/embed";
import {
  createAppStandaloneLaunchReceiver,
  createExternalBlueprintImporter,
  handleExternalUrl,
  registerExternalUrlHandler,
  type ExternalBlueprintImportStatus,
} from "@/app/launch";
import { WorkbenchApp } from "@/app/shell/workbench-app";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorldDocument } from "@/domain/document/world-document";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createRegistryContract } from "@/registry";
import {
  LAUNCH_MESSAGE_TYPES,
  LAUNCH_PROTOCOL_VERSION,
  type ReceiverMessageEventLike,
  type ReceiverServiceWorkerContainerLike,
} from "@/shared/launch";
import { createAppTestHost, createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createFakeIndexedDbFactory } from "@/tests/shared/fake-indexed-db";

const sampleNativeBlueprint = JSON.parse(
  readFileSync("public/blueprints/getting-started-tutorial.json", "utf8"),
) as Record<string, unknown>;

function createTestWorkspace() {
  const workspace: WorkspaceContract = {
    state: createWorkspaceState(),
    registry: createRegistryContract(),
    app: null,
    editor: null,
    render: null,
    simulation: null,
    sync: null,
    audio: null,
    blueprintPlanner: null,
  };
  return workspace;
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe("external-blueprint-importer & launch integration", () => {
  const cleanups: Array<() => void> = [];
  let activeRoot: Root | null = null;
  let activeContainer: HTMLDivElement | null = null;

  beforeEach(() => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
  });

  afterEach(async () => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    if (activeRoot !== null) {
      const rootToUnmount = activeRoot;
      activeRoot = null;
      await act(async () => {
        rootToUnmount.unmount();
      });
    }
    if (activeContainer !== null) {
      activeContainer.remove();
      activeContainer = null;
    }
    window.localStorage.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("queues URLs before handler registration and drains strictly once across StrictMode double-mount", async () => {
    const seen: string[] = [];

    const firstPending = handleExternalUrl("https://cdn.example/early-1.json?sig=a+b", {
      requestId: "req-early-1",
    });
    const secondPending = handleExternalUrl("https://cdn.example/early-2.json", {
      requestId: "req-early-2",
    });

    // 模拟 React StrictMode 首轮挂载即立刻注销。
    const unregisterFirst = registerExternalUrlHandler(async (url) => {
      seen.push(`stale:${url}`);
    });
    unregisterFirst();

    const unregisterSecond = registerExternalUrlHandler(async (url) => {
      seen.push(url);
    });
    cleanups.push(unregisterSecond);

    await expect(firstPending).resolves.toBeUndefined();
    await expect(secondPending).resolves.toBeUndefined();

    expect(seen).toEqual([
      "https://cdn.example/early-1.json?sig=a+b",
      "https://cdn.example/early-2.json",
    ]);
  });

  it("processes URLs serially in FIFO order, waits for open SaveBlueprintDialog via MobX when(), and separates URL_ACCEPTED / URL_HANDLED / URL_HANDLE_FAILED", async () => {
    const workspace = createTestWorkspace();
    const appHost = createAppTestHost(workspace);
    cleanups.push(() => appHost.dispose());

    const bpA = { ...sampleNativeBlueprint, name: "蓝图 A" };
    const bpB = { ...sampleNativeBlueprint, name: "蓝图 B" };

    let resolveFetchB!: (response: Response) => void;
    const fetchBPromise = new Promise<Response>((resolve) => {
      resolveFetchB = resolve;
    });

    vi.stubGlobal("fetch", vi.fn<typeof fetch>((url) => {
      const target = String(url);
      if (target.endsWith("/a.json")) {
        return Promise.resolve(new Response(JSON.stringify(bpA)));
      }
      if (target.endsWith("/b.json")) {
        return fetchBPromise;
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }));

    const statuses: ExternalBlueprintImportStatus[] = [];
    const importer = createExternalBlueprintImporter({
      appHost,
      registry: workspace.registry,
      onStatusChange: (status) => statuses.push(status),
    });
    cleanups.push(() => importer.dispose());
    cleanups.push(registerExternalUrlHandler(importer.handleUrl));

    const listeners = new Set<(event: ReceiverMessageEventLike) => void>();
    const swContainer: ReceiverServiceWorkerContainerLike = {
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
    };
    const receiver = createAppStandaloneLaunchReceiver({
      serviceWorker: swContainer,
      consumeFallbackOnStart: false,
    });
    cleanups.push(() => receiver.dispose());

    // 先手动打开一个未提交保存弹窗，模拟用户正在保存自有蓝图。
    appHost.saveBlueprintDialog.openSelection(null);
    expect(appHost.saveBlueprintDialog.dialogState.visible).toBe(true);
    expect(appHost.saveBlueprintDialog.source).toBe("selection");

    const repliesA: Array<Record<string, unknown>> = [];
    const sendOpen = (requestId: string, url: string, sink: Array<Record<string, unknown>>) => {
      for (const listener of listeners) {
        listener({
          origin: window.location.origin,
          ports: [{ postMessage: (msg) => sink.push(msg as Record<string, unknown>) }],
          data: {
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId,
            type: LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL,
            url,
          },
        });
      }
    };

    sendOpen("req-a", "https://cdn.example/a.json", repliesA);

    // 收到消息时立刻回传 URL_ACCEPTED，但因为已有保存框未关闭，A 不会覆盖当前弹窗也不会提前 URL_HANDLED。
    expect(repliesA.map((m) => m.type)).toEqual([LAUNCH_MESSAGE_TYPES.URL_ACCEPTED]);
    await flushMicrotasks();
    expect(appHost.saveBlueprintDialog.source).toBe("selection");
    expect(appHost.saveBlueprintDialog.document).toBeNull();
    expect(repliesA.map((m) => m.type)).toEqual([LAUNCH_MESSAGE_TYPES.URL_ACCEPTED]);

    // 入队第二条 URL B，应排队等待 A。
    const repliesB: Array<Record<string, unknown>> = [];
    sendOpen("req-b", "https://cdn.example/b.json", repliesB);
    expect(repliesB.map((m) => m.type)).toEqual([LAUNCH_MESSAGE_TYPES.URL_ACCEPTED]);

    // 用户关闭先前的保存对话框，A 立即调用 openImported 并触发 URL_HANDLED（不等待 A 的保存按钮）。
    runInAction(() => {
      appHost.saveBlueprintDialog.close();
    });
    await vi.waitFor(() => {
      expect(repliesA.map((m) => m.type)).toEqual([
        LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
        LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      ]);
    });
    expect(appHost.saveBlueprintDialog.dialogState.visible).toBe(true);
    expect(appHost.saveBlueprintDialog.source).toBe("import");
    expect(appHost.saveBlueprintDialog.document?.name).toBe("蓝图 A");

    // 释放 B 的网络请求；因 A 的保存框仍打开，B 必须继续等待，不得覆盖 A。
    resolveFetchB(new Response(JSON.stringify(bpB)));
    await flushMicrotasks();
    expect(appHost.saveBlueprintDialog.document?.name).toBe("蓝图 A");
    expect(repliesB.map((m) => m.type)).toEqual([LAUNCH_MESSAGE_TYPES.URL_ACCEPTED]);

    // 用户关闭 A 的保存框后，B 弹出并回报 URL_HANDLED。
    runInAction(() => {
      appHost.saveBlueprintDialog.close();
    });
    await vi.waitFor(() => {
      expect(repliesB.map((m) => m.type)).toEqual([
        LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
        LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      ]);
    });
    expect(appHost.saveBlueprintDialog.dialogState.visible).toBe(true);
    expect(appHost.saveBlueprintDialog.document?.name).toBe("蓝图 B");

    // 关闭 B，再发送失败 URL，确认回传 URL_HANDLE_FAILED 并可 dismissError。
    runInAction(() => {
      appHost.saveBlueprintDialog.close();
    });
    const repliesFail: Array<Record<string, unknown>> = [];
    sendOpen("req-fail", "https://cdn.example/missing.json", repliesFail);
    await vi.waitFor(() => {
      expect(repliesFail.map((m) => m.type)).toEqual([
        LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
        LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED,
      ]);
    });
    expect(importer.getStatus().state).toBe("error");
    importer.dismissError();
    expect(importer.getStatus().state).toBe("idle");
    expect(statuses.some((entry) => entry.state === "loading")).toBe(true);
  });

  it("supports cancelCurrent() without transitioning into error state", async () => {
    const workspace = createTestWorkspace();
    const appHost = createAppTestHost(workspace);
    cleanups.push(() => appHost.dispose());

    vi.stubGlobal("fetch", vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError")),
        { once: true },
      );
    })));

    const importer = createExternalBlueprintImporter({
      appHost,
      registry: workspace.registry,
    });
    cleanups.push(() => importer.dispose());

    const pending = importer.handleUrl("https://cdn.example/slow.json");
    expect(importer.getStatus().state).toBe("loading");

    importer.cancelCurrent();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(importer.getStatus().state).toBe("idle");
    expect(appHost.saveBlueprintDialog.dialogState.visible).toBe(false);
  });

  it("mounts importer in WorkbenchApp (including StrictMode), renders non-blocking loading/error banners, opens SaveBlueprintDialog without changing active base or canvas, and renders zero DOM when idle", async () => {
    const workspace = createTestWorkspace();
    const initialDocument = createWorldDocument({ baseId: "wuling_protocol_core" });
    const editorHost = createEditorTestHost(workspace, {
      persistence: "memory",
      initialDocument,
    });
    cleanups.push(() => editorHost.dispose());
    await editorHost.internalDocuments.ready();

    const appHost = createAppTestHost(workspace);
    cleanups.push(() => appHost.dispose());

    let resolveRemoteFetch!: (response: Response) => void;
    const remoteFetchPromise = new Promise<Response>((resolve) => {
      resolveRemoteFetch = resolve;
    });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>((url) => {
      const target = String(url);
      if (target === "https://cdn.example/tutorial.json") {
        return remoteFetchPromise;
      }
      if (target === "https://cdn.example/not-found.json") {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
      return Promise.resolve(new Response(JSON.stringify({ versions: [] })));
    }));

    activeContainer = document.createElement("div");
    document.body.appendChild(activeContainer);
    activeRoot = createRoot(activeContainer);

    await act(async () => {
      activeRoot!.render(
        <StrictMode>
          <WorkbenchApp appHost={appHost} />
        </StrictMode>,
      );
    });
    await act(async () => {
      await flushMicrotasks(10);
    });

    // 正常态零 DOM（不出现外部导入提示容器）
    expect(activeContainer.querySelector(".external-blueprint-import-notice")).toBeNull();

    // 1. 触发成功外部导入：显示加载中提示并支持取消；加载完成弹出保存对话框且不改主画布基地
    let firstImportPromise!: Promise<void>;
    await act(async () => {
      firstImportPromise = handleExternalUrl("https://cdn.example/tutorial.json");
      await flushMicrotasks(4);
    });

    const loadingBanner = activeContainer.querySelector(".external-blueprint-import-notice");
    expect(loadingBanner?.getAttribute("role")).toBe("status");
    expect(loadingBanner?.textContent).toContain("正在导入外部蓝图");

    await act(async () => {
      resolveRemoteFetch(new Response(JSON.stringify({
        ...sampleNativeBlueprint,
        name: "外部导入测试图",
        baseId: "draft_box",
      })));
      await firstImportPromise;
      await flushMicrotasks(8);
    });

    expect(activeContainer.querySelector(".external-blueprint-import-notice")).toBeNull();
    expect(appHost.saveBlueprintDialog.dialogState.visible).toBe(true);
    expect(appHost.saveBlueprintDialog.source).toBe("import");
    expect(appHost.saveBlueprintDialog.document?.name).toBe("外部导入测试图");
    expect(document.title).toBe("🔔 待保存蓝图 - 终末地工业系统仿真器");
    expect(activeContainer.querySelector('[data-dialog-key="save-blueprint"]')).not.toBeNull();
    // 绝不更改工作台当前基地与主画布文档
    expect(editorHost.document.getSnapshot().baseId).toBe("wuling_protocol_core");

    // 在 WorkbenchApp 中待保存期间切换语言，document.title 自动同步
    await act(async () => {
      appHost.internalActions.setLocale("en-US");
      await flushMicrotasks(4);
    });
    expect(document.title).toBe("🔔 Pending Blueprint - Endfield Industrial System Simulator");

    // 关闭弹窗，立刻恢复对应语言的正常标题，再验证失败横幅与关闭按钮
    await act(async () => {
      appHost.saveBlueprintDialog.close();
      await flushMicrotasks(4);
    });
    expect(document.title).toBe("Endfield Industrial System Simulator");

    await act(async () => {
      appHost.internalActions.setLocale("zh-CN");
      await flushMicrotasks(4);
    });
    expect(document.title).toBe("终末地工业系统仿真器");

    await act(async () => {
      await expect(handleExternalUrl("https://cdn.example/not-found.json")).rejects.toMatchObject({
        code: "HTTP_ERROR",
      });
      await flushMicrotasks(4);
    });

    const errorBanner = activeContainer.querySelector(".external-blueprint-import-notice-error");
    expect(errorBanner?.getAttribute("role")).toBe("alert");
    expect(errorBanner?.textContent).toContain("外部蓝图导入失败");
    const dismissButton = errorBanner?.querySelector("button");
    expect(dismissButton).not.toBeNull();

    await act(async () => {
      dismissButton!.click();
      await flushMicrotasks(4);
    });
    expect(activeContainer.querySelector(".external-blueprint-import-notice")).toBeNull();
  });

  it("manages document.title across external import dialog lifecycle, save failures, queueing, local dialogs, locale switch, and dispose", async () => {
    const previousTitle = document.title;
    const workspace = createTestWorkspace();
    const appHost = createAppTestHost(workspace);
    cleanups.push(() => appHost.dispose());
    cleanups.push(() => {
      document.title = previousTitle;
    });

    const bp1 = { ...sampleNativeBlueprint, name: "外部图 1" };
    const bp2 = { ...sampleNativeBlueprint, name: "外部图 2" };
    vi.stubGlobal("fetch", vi.fn<typeof fetch>((url) => {
      const target = String(url);
      if (target.endsWith("/1.json")) {
        return Promise.resolve(new Response(JSON.stringify(bp1)));
      }
      if (target.endsWith("/2.json")) {
        return Promise.resolve(new Response(JSON.stringify(bp2)));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    }));

    const importer = createExternalBlueprintImporter({
      appHost,
      registry: workspace.registry,
      getBaseTitle: () => appHost.actions.translate("app.title"),
      getPendingTitlePrefix: () => appHost.actions.translate("app.pendingBlueprintTitlePrefix"),
    });
    cleanups.push(() => importer.dispose());
    cleanups.push(registerExternalUrlHandler(importer.handleUrl));

    const listeners = new Set<(event: ReceiverMessageEventLike) => void>();
    const receiver = createAppStandaloneLaunchReceiver({
      serviceWorker: {
        addEventListener: (_type, listener) => listeners.add(listener),
        removeEventListener: (_type, listener) => listeners.delete(listener),
      },
      consumeFallbackOnStart: false,
    });
    cleanups.push(() => receiver.dispose());

    // 1. 初始正常态标题
    expect(document.title).toBe("终末地工业系统仿真器");

    // 2. 本地框选/导入打开弹窗不影响标题
    runInAction(() => {
      appHost.saveBlueprintDialog.openSelection(null);
    });
    expect(document.title).toBe("终末地工业系统仿真器");
    runInAction(() => {
      appHost.saveBlueprintDialog.close();
    });
    expect(document.title).toBe("终末地工业系统仿真器");

    runInAction(() => {
      appHost.saveBlueprintDialog.openImported(appHost.saveBlueprintDialog.document ?? createWorldDocument({ baseId: "tundra_hub" }) as never, null);
    });
    expect(document.title).toBe("终末地工业系统仿真器");
    runInAction(() => {
      appHost.saveBlueprintDialog.close();
    });

    // 3. 外部 URL 弹出后同步更新 document.title，且 URL_HANDLED 回传一致 pageTitle
    const replies1: Array<Record<string, unknown>> = [];
    for (const listener of listeners) {
      listener({
        origin: window.location.origin,
        ports: [{ postMessage: (msg) => replies1.push(msg as Record<string, unknown>) }],
        data: {
          protocolVersion: LAUNCH_PROTOCOL_VERSION,
          requestId: "req-title-1",
          type: LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL,
          url: "https://cdn.example/1.json",
        },
      });
    }

    await vi.waitFor(() => {
      expect(replies1.map((m) => m.type)).toEqual([
        LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
        LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      ]);
    });
    expect(document.title).toBe("🔔 待保存蓝图 - 终末地工业系统仿真器");
    expect(replies1[1]?.payload).toEqual({
      pageTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器",
    });

    // 4. 待保存期间保存失败（弹窗未关闭）继续保留待保存标题
    expect(appHost.saveBlueprintDialog.dialogState.visible).toBe(true);
    expect(document.title).toBe("🔔 待保存蓝图 - 终末地工业系统仿真器");

    // 5. 待保存期间切换语言后调用 syncDocumentTitle() 同步到新语言且保留前缀
    appHost.internalActions.setLocale("en-US");
    importer.syncDocumentTitle();
    expect(document.title).toBe("🔔 Pending Blueprint - Endfield Industrial System Simulator");

    // 6. 队列中紧接着有下一条外部蓝图：关闭第一条后立刻弹出第二条并再次保留待保存前缀
    const secondPromise = importer.handleUrl("https://cdn.example/2.json");
    await flushMicrotasks();
    runInAction(() => {
      appHost.saveBlueprintDialog.markSaved();
      appHost.saveBlueprintDialog.close();
    });
    await secondPromise;
    expect(appHost.saveBlueprintDialog.dialogState.visible).toBe(true);
    expect(appHost.saveBlueprintDialog.document?.name).toBe("外部图 2");
    expect(document.title).toBe("🔔 Pending Blueprint - Endfield Industrial System Simulator");

    // 7. 取消/关闭第二条后立刻恢复为正常标题
    runInAction(() => {
      appHost.saveBlueprintDialog.close();
    });
    expect(document.title).toBe("Endfield Industrial System Simulator");

    // 8. dispose() 清理监听并恢复正常标题
    await importer.handleUrl("https://cdn.example/1.json");
    expect(document.title).toBe("🔔 Pending Blueprint - Endfield Industrial System Simulator");
    importer.dispose();
    expect(document.title).toBe("Endfield Industrial System Simulator");
  });

  it("includes optional launchUrl on embed ready and state messages only for valid single-blueprint URLs", () => {
    vi.useFakeTimers();

    const makeMockBridgeWindow = (href: string | undefined) => {
      const targetEvents = new EventTarget();
      const postMessage = vi.fn();
      const parentWindow = { postMessage } as unknown as Window;
      const childWindow = Object.assign(targetEvents, {
        parent: parentWindow,
        location: href === undefined ? undefined : { href },
      }) as unknown as Window;
      const bridge = createBlueprintEmbedBridge(childWindow);
      cleanups.push(() => bridge.dispose());

      const connect = () => {
        childWindow.dispatchEvent(new MessageEvent("message", {
          source: parentWindow,
          origin: "https://host.example",
          data: { channel: BLUEPRINT_EMBED_CHANNEL, version: 1, type: "connect" },
        }));
      };
      return { bridge, connect, postMessage };
    };

    const blueprintFileUrl = "https://cdn.example/sub/bp.json?token=a+b&sig=123";
    const singleHref = `https://planner.example/viewer/?embed=blueprint&blueprintUrl=${encodeURIComponent(blueprintFileUrl)}`;
    const expectedLaunchUrl = `https://planner.example/launch/#url=${encodeURIComponent(blueprintFileUrl)}`;

    const single = makeMockBridgeWindow(singleHref);
    single.connect();
    expect(single.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "state",
        launchUrl: expectedLaunchUrl,
      }),
      "https://host.example",
    );

    const workspace = createTestWorkspace();
    const appHost = createAppTestHost(workspace, { mode: "embed" });
    cleanups.push(() => appHost.dispose());

    single.bridge.attach(appHost);
    expect(single.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "ready",
        launchUrl: expectedLaunchUrl,
      }),
      "https://host.example",
    );

    vi.advanceTimersByTime(500);
    expect(single.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: "state",
        launchUrl: expectedLaunchUrl,
      }),
      "https://host.example",
    );

    // 清单模式或无 location 时不携带 launchUrl，保持完全向后兼容
    const layoutHref = `https://planner.example/viewer/?embed=${encodeURIComponent(JSON.stringify([{ f: "a.json", p: "0x0" }]))}`;
    const layoutBridge = makeMockBridgeWindow(layoutHref);
    layoutBridge.connect();
    const layoutStateMsg = layoutBridge.postMessage.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(layoutStateMsg.type).toBe("state");
    expect("launchUrl" in layoutStateMsg).toBe(false);

    const noLocationBridge = makeMockBridgeWindow(undefined);
    noLocationBridge.connect();
    const noLocationMsg = noLocationBridge.postMessage.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(noLocationMsg.type).toBe("state");
    expect("launchUrl" in noLocationMsg).toBe(false);
  });
});
