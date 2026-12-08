// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildLaunchBridgeUrl,
  consumeFallbackLaunchPayload,
  createHostLauncher,
  createLaunchRequestId,
  decodeLaunchParamValue,
  encodeLaunchParamValue,
  isLaunchMessage,
  isUrlHandledMessage,
  LAUNCH_BRIDGE_HANDSHAKE_TYPE,
  LAUNCH_BRIDGE_READY_TYPE,
  LAUNCH_MESSAGE_TYPES,
  LAUNCH_PROTOCOL_VERSION,
  LaunchStateMachine,
  openInStandalone,
  parseLaunchBridgeUrl,
  redactUrlForLog,
  storeFallbackLaunchPayload,
  validateExternalUrl,
  type FallbackPayloadHistoryLike,
  type FallbackPayloadStorageLike,
  type LaunchWindowTargetLike,
} from "@/shared/launch";

function createMemoryStorage(options?: { readonly throwOnSet?: boolean }): FallbackPayloadStorageLike {
  const map = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      if (options?.throwOnSet) {
        throw new DOMException("Storage disabled", "SecurityError");
      }
      map.set(key, value);
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

describe("launch protocol", () => {
  it("validates all 13 discriminated union message variants", () => {
    const validMessages: readonly unknown[] = [
      { protocolVersion: 1, requestId: "r1", type: LAUNCH_MESSAGE_TYPES.DISCOVER_INSTANCE, sourceOrigin: "https://a.test" },
      { protocolVersion: 1, requestId: "r2", type: LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND, clientId: "c1", focused: true },
      { protocolVersion: 1, requestId: "r3", type: LAUNCH_MESSAGE_TYPES.INSTANCE_NOT_FOUND, reason: "none" },
      { protocolVersion: 1, requestId: "r4", type: LAUNCH_MESSAGE_TYPES.INSTANCE_PROBE, probeId: "p1" },
      { protocolVersion: 1, requestId: "r5", type: LAUNCH_MESSAGE_TYPES.INSTANCE_READY, probeId: "p1", lastFocusedAt: 1234 },
      { protocolVersion: 1, requestId: "r6", type: LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL, url: "https://example.com/a" },
      { protocolVersion: 1, requestId: "r7", type: LAUNCH_MESSAGE_TYPES.URL_ACCEPTED, url: "https://example.com/a" },
      { protocolVersion: 1, requestId: "r8", type: LAUNCH_MESSAGE_TYPES.URL_HANDLED, url: "https://example.com/a" },
      { protocolVersion: 1, requestId: "r9", type: LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED, url: "https://example.com/a", error: "fail" },
      { protocolVersion: 1, requestId: "r10", type: LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED, clientId: "c1" },
      { protocolVersion: 1, requestId: "r11", type: LAUNCH_MESSAGE_TYPES.FOCUS_FAILED, clientId: "c1", error: "blocked" },
      { protocolVersion: 1, requestId: "r12", type: LAUNCH_MESSAGE_TYPES.REQUEST_FAILED, error: "timeout", code: "TIMEOUT" },
      { protocolVersion: 1, requestId: "r13", type: LAUNCH_MESSAGE_TYPES.RETRY_FOCUS, targetClientId: "c1" },
    ];

    for (const msg of validMessages) {
      expect(isLaunchMessage(msg)).toBe(true);
    }

    expect(isLaunchMessage({ protocolVersion: 2, requestId: "r1", type: "DISCOVER_INSTANCE" })).toBe(false);
    expect(isLaunchMessage({ protocolVersion: 1, requestId: "", type: "DISCOVER_INSTANCE" })).toBe(false);
    expect(isLaunchMessage({ protocolVersion: 1, requestId: "r1", type: "PWA_SKIP_WAITING" })).toBe(false);
    expect(isLaunchMessage({ protocolVersion: 1, requestId: "r5", type: "INSTANCE_READY", probeId: "p1", lastFocusedAt: -1 })).toBe(false);
    expect(isLaunchMessage(null)).toBe(false);
  });

  it("validates optional payload.pageTitle on URL_HANDLED messages", () => {
    expect(isUrlHandledMessage({
      protocolVersion: 1,
      requestId: "r-title-1",
      type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      url: "https://example.com/a",
    })).toBe(true);

    expect(isLaunchMessage({
      protocolVersion: 1,
      requestId: "r-title-2",
      type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      url: "https://example.com/a",
      payload: { pageTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器" },
    })).toBe(true);

    expect(isUrlHandledMessage({
      protocolVersion: 1,
      requestId: "r-title-3",
      type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      url: "https://example.com/a",
      payload: {},
    })).toBe(true);

    expect(isUrlHandledMessage({
      protocolVersion: 1,
      requestId: "r-title-bad-payload",
      type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      url: "https://example.com/a",
      payload: "not-an-object",
    })).toBe(false);

    expect(isLaunchMessage({
      protocolVersion: 1,
      requestId: "r-title-bad-field",
      type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      url: "https://example.com/a",
      payload: { pageTitle: 123 },
    })).toBe(false);
  });

  it("generates unique request ids even when crypto.randomUUID is unavailable", () => {
    const id1 = createLaunchRequestId();
    const id2 = createLaunchRequestId();
    expect(id1).not.toBe(id2);
    expect(id1.length).toBeGreaterThan(8);

    const originalCrypto = globalThis.crypto;
    vi.stubGlobal("crypto", undefined);
    try {
      const fallback1 = createLaunchRequestId();
      const fallback2 = createLaunchRequestId();
      expect(fallback1).not.toBe(fallback2);
      expect(fallback1.startsWith("launch-")).toBe(true);
    } finally {
      vi.stubGlobal("crypto", originalCrypto);
    }
  });
});

describe("launch url utilities", () => {
  it("losslessly roundtrips query, fragment, Unicode, and '+' characters", () => {
    const originalUrl = "https://bp.example.com/蓝图?name=a+b%2B1&token=x+y==#section+2/节点";
    const encoded = encodeLaunchParamValue(originalUrl);
    expect(decodeLaunchParamValue(encoded)).toBe(originalUrl);

    const bridgeUrl = buildLaunchBridgeUrl(originalUrl, {
      baseUrl: "https://app.example.com/some/path",
    });
    expect(bridgeUrl.startsWith("https://app.example.com/launch/#url=")).toBe(true);

    const parsed = parseLaunchBridgeUrl(bridgeUrl);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind === "ok") {
      expect(parsed.url).toBe(originalUrl);
    }

    // 手写未编码 '+' 也不应被当作空格。
    const manualBridge = "https://app.example.com/launch/#foo=1&url=https://bp.example.com/?q=a+b";
    const parsedManual = parseLaunchBridgeUrl(manualBridge);
    expect(parsedManual.kind).toBe("ok");
    if (parsedManual.kind === "ok") {
      expect(parsedManual.url).toBe("https://bp.example.com/?q=a+b");
    }
  });

  it("rejects dangerous protocols, control characters, and malformed URLs", () => {
    const invalidInputs = [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "https://example.com/\nfoo",
      "java\tscript:alert(1)",
      " https://example.com/",
      "https://",
      "/relative/path",
      "",
    ];

    for (const raw of invalidInputs) {
      expect(validateExternalUrl(raw).valid).toBe(false);
    }

    expect(validateExternalUrl("https://trusted.example.com/ok").valid).toBe(true);
    expect(
      validateExternalUrl("https://blocked.example.com/ok", {
        validateUrl: (_raw, parsed) => parsed.hostname === "trusted.example.com",
      }).valid,
    ).toBe(false);
  });

  it("redacts sensitive URL parts in logs", () => {
    expect(redactUrlForLog("https://user:pass@example.com/a/very/long/sensitive/path/1234567890?secret=abc#hash"))
      .toBe("https://example.com/a/very/long/sensitive/path/1234…");
    expect(redactUrlForLog("not a valid url?token=secret")).toBe("[invalid-url]");
  });

  it("stores and consumes fallback payload via sessionStorage first, then fragment with replaceState cleanup", () => {
    const targetUrl = "https://bp.example.com/view?blueprint=a+b#pos=1";
    const storage = createMemoryStorage();
    const replaceState = vi.fn<FallbackPayloadHistoryLike["replaceState"]>();

    const stored = storeFallbackLaunchPayload(targetUrl, {
      baseUrl: "https://app.example.com/launch/",
      standaloneUrl: "/",
      storage,
      requestId: "req-1",
      now: () => 1000,
    });
    expect(stored.storedInSessionStorage).toBe(true);
    expect(stored.navigationUrl).toBe("https://app.example.com/");

    const consumed = consumeFallbackLaunchPayload({
      storage,
      currentUrl: stored.navigationUrl,
      history: { replaceState },
      now: () => 2000,
    });
    expect(consumed).toEqual({
      url: targetUrl,
      source: "sessionStorage",
      requestId: "req-1",
    });
    expect(replaceState).not.toHaveBeenCalled();

    // 再次消费应为空（已移除）。
    expect(consumeFallbackLaunchPayload({ storage, currentUrl: stored.navigationUrl, now: () => 2000 })).toBeNull();

    // sessionStorage 不可用时回退到 #launchUrl=，消费后用 replaceState 清理地址栏但保留其余参数。
    const disabledStorage = createMemoryStorage({ throwOnSet: true });
    const fragmentFallback = storeFallbackLaunchPayload(targetUrl, {
      baseUrl: "https://app.example.com/launch/",
      standaloneUrl: "/?mode=demo#keep=yes",
      storage: disabledStorage,
    });
    expect(fragmentFallback.storedInSessionStorage).toBe(false);
    expect(fragmentFallback.navigationUrl).toContain("launchUrl=");

    const consumedFragment = consumeFallbackLaunchPayload({
      storage: disabledStorage,
      currentUrl: fragmentFallback.navigationUrl,
      history: { replaceState },
    });
    expect(consumedFragment).toEqual({
      url: targetUrl,
      source: "fragment",
    });
    expect(replaceState).toHaveBeenCalledWith(null, "", "/?mode=demo#keep=yes");
  });
});

describe("LaunchStateMachine", () => {
  it("tracks legal transitions and blocks illegal or post-terminal transitions", () => {
    let clock = 100;
    const machine = new LaunchStateMachine({ now: () => (clock += 10) });
    const listener = vi.fn();
    const unsubscribe = machine.subscribe(listener);

    machine.transition("DISCOVERING", "start");
    machine.transition("INSTANCE_FOUND", "found");
    machine.transition("DELIVERING", "send");
    machine.transition("WAITING_ACK", "accepted");
    machine.transition("FOCUSING", "handled");
    machine.transition("COMPLETED", "done");

    expect(machine.getState()).toBe("COMPLETED");
    expect(machine.isTerminal()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(6);
    expect(() => machine.transition("FALLBACK")).toThrow();
    expect(machine.getHistory().map((entry) => entry.to)).toEqual([
      "INITIALIZING",
      "DISCOVERING",
      "INSTANCE_FOUND",
      "DELIVERING",
      "WAITING_ACK",
      "FOCUSING",
      "COMPLETED",
    ]);

    unsubscribe();
    machine.dispose();
  });
});

describe("host launcher", () => {
  const disposers: Array<() => void> = [];

  afterEach(() => {
    while (disposers.length > 0) {
      disposers.pop()?.();
    }
    vi.restoreAllMocks();
  });

  it("calls window.open synchronously with noopener for fragment transport even when window.open returns null", () => {
    const windowOpen = vi.fn(() => null);
    const result = openInStandalone("https://bp.example.com/?x=1+2", {
      baseUrl: "https://app.example.com/",
      windowOpen,
    });
    disposers.push(result.dispose);

    expect(result.ok).toBe(true);
    expect(windowOpen).toHaveBeenCalledTimes(1);
    expect(windowOpen).toHaveBeenCalledWith(
      "https://app.example.com/launch/#url=https%3A%2F%2Fbp.example.com%2F%3Fx%3D1%2B2",
      "_blank",
      "noopener",
    );
  });

  it("rejects unsafe URLs synchronously without calling window.open", () => {
    const windowOpen = vi.fn(() => null);
    const launcher = createHostLauncher({ baseUrl: "https://app.example.com/" });
    const result = launcher.openInStandalone("javascript:alert(1)", { windowOpen });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invalid-url");
    }
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it("supports opt-in postMessage transport with targetOrigin and source verification", () => {
    const targetWindow: LaunchWindowTargetLike = {
      postMessage: vi.fn(),
    };
    const listeners = new Set<(event: MessageEvent<unknown>) => void>();
    const messageTarget = {
      addEventListener: (_type: "message", listener: (event: MessageEvent<unknown>) => void) => {
        listeners.add(listener);
      },
      removeEventListener: (_type: "message", listener: (event: MessageEvent<unknown>) => void) => {
        listeners.delete(listener);
      },
    };

    const result = openInStandalone("https://bp.example.com/test", {
      baseUrl: "https://app.example.com/",
      transport: "postMessage",
      targetOrigin: "https://app.example.com",
      windowOpen: () => targetWindow,
      messageTarget,
    });
    disposers.push(result.dispose);

    expect(result.ok).toBe(true);

    // 不匹配的 origin 或 source 必须被忽略。
    for (const listener of listeners) {
      listener({
        origin: "https://evil.example.com",
        source: targetWindow as unknown as MessageEventSource,
        data: { protocolVersion: LAUNCH_PROTOCOL_VERSION, type: LAUNCH_BRIDGE_READY_TYPE },
      } as MessageEvent<unknown>);
      listener({
        origin: "https://app.example.com",
        source: {} as MessageEventSource,
        data: { protocolVersion: LAUNCH_PROTOCOL_VERSION, type: LAUNCH_BRIDGE_READY_TYPE },
      } as MessageEvent<unknown>);
    }
    expect(targetWindow.postMessage).not.toHaveBeenCalled();

    // 来源与源窗口匹配时完成握手投递。
    for (const listener of listeners) {
      listener({
        origin: "https://app.example.com",
        source: targetWindow as unknown as MessageEventSource,
        data: { protocolVersion: LAUNCH_PROTOCOL_VERSION, type: LAUNCH_BRIDGE_READY_TYPE },
      } as MessageEvent<unknown>);
    }
    expect(targetWindow.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        protocolVersion: LAUNCH_PROTOCOL_VERSION,
        type: LAUNCH_BRIDGE_HANDSHAKE_TYPE,
        url: "https://bp.example.com/test",
      }),
      "https://app.example.com",
    );
  });
});
