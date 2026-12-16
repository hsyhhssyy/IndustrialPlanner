import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeIndexedDbFactory } from "./fake-indexed-db";

const originalStorageDescriptor = Object.getOwnPropertyDescriptor(navigator, "storage");

function stubBrowserStorage(storage: Partial<Pick<StorageManager, "persisted" | "persist">> | undefined) {
  Object.defineProperty(navigator, "storage", { configurable: true, value: storage });
}

function createPendingPermission() {
  let reply!: (granted: boolean) => void;
  const request = new Promise<boolean>((resolve) => { reply = resolve; });
  return { request, reply };
}

describe("浏览器存储保护", () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => {
    if (originalStorageDescriptor) Object.defineProperty(navigator, "storage", originalStorageDescriptor);
    else Reflect.deleteProperty(navigator, "storage");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("读取已有授权，跳过重复申请，主动复查读取浏览器状态", async () => {
    const persisted = vi.fn<StorageManager["persisted"]>().mockResolvedValue(true);
    const persist = vi.fn<StorageManager["persist"]>().mockResolvedValue(true);
    stubBrowserStorage({ persisted, persist });
    const storage = await import("@/shared/storage/browser-storage-persistence");

    await expect(storage.requestBrowserStoragePersistence("automatic")).resolves.toBe("protected");
    await expect(storage.requestBrowserStoragePersistence("manual")).resolves.toBe("protected");
    persisted.mockClear();
    await expect(storage.queryBrowserStoragePersistence()).resolves.toBe("protected");
    expect(persisted).toHaveBeenCalledOnce();
    expect(storage.getBrowserStoragePersistenceStatus()).toBe("protected");
    expect(persist).not.toHaveBeenCalled();
  });

  it("合并自动申请，拒绝后保留手动重试，授权后通知状态更新", async () => {
    const permission = createPendingPermission();
    let granted = false;
    const persist = vi.fn<StorageManager["persist"]>()
      .mockReturnValueOnce(permission.request)
      .mockResolvedValueOnce(false)
      .mockImplementationOnce(async () => { granted = true; return true; });
    stubBrowserStorage({ persisted: async () => granted, persist });
    const storage = await import("@/shared/storage/browser-storage-persistence");
    const observed: string[] = [];
    const unsubscribe = storage.subscribeToBrowserStoragePersistence(() => {
      observed.push(storage.getBrowserStoragePersistenceStatus());
    });

    try {
      await expect(storage.queryBrowserStoragePersistence()).resolves.toBe("unprotected");
      expect(persist).not.toHaveBeenCalled();

      const automaticRequests = Promise.all([
        storage.requestBrowserStoragePersistence("automatic"),
        storage.requestBrowserStoragePersistence("automatic"),
      ]);
      permission.reply(false);
      await expect(automaticRequests).resolves.toEqual(["unprotected", "unprotected"]);
      await expect(storage.requestBrowserStoragePersistence("automatic")).resolves.toBe("unprotected");
      expect(persist).toHaveBeenCalledOnce();
      expect(storage.getBrowserStoragePersistenceStatus()).toBe("unprotected");

      await expect(storage.requestBrowserStoragePersistence("manual")).resolves.toBe("unprotected");
      await expect(storage.requestBrowserStoragePersistence("manual")).resolves.toBe("protected");
      await expect(storage.queryBrowserStoragePersistence()).resolves.toBe("protected");
      expect(persist).toHaveBeenCalledTimes(3);
      expect(observed.at(-1)).toBe("protected");
    } finally {
      unsubscribe();
    }
  });

  it("刷新后记住拒绝并保留手动重试，浏览器已有授权时仍显示已保护", async () => {
    let granted = false;
    const persist = vi.fn<StorageManager["persist"]>().mockResolvedValue(false);
    stubBrowserStorage({ persisted: async () => granted, persist });
    const firstPage = await import("@/shared/storage/browser-storage-persistence");
    await expect(firstPage.requestBrowserStoragePersistence("automatic")).resolves.toBe("unprotected");
    expect(persist).toHaveBeenCalledOnce();

    vi.resetModules();
    const reloaded = await import("@/shared/storage/browser-storage-persistence");
    await expect(reloaded.requestBrowserStoragePersistence("automatic")).resolves.toBe("unprotected");
    expect(persist).toHaveBeenCalledOnce();
    await expect(reloaded.requestBrowserStoragePersistence("manual")).resolves.toBe("unprotected");
    expect(persist).toHaveBeenCalledTimes(2);

    granted = true;
    vi.resetModules();
    const protectedPage = await import("@/shared/storage/browser-storage-persistence");
    await expect(protectedPage.requestBrowserStoragePersistence("automatic")).resolves.toBe("protected");
    expect(protectedPage.getBrowserStoragePersistenceStatus()).toBe("protected");
    expect(persist).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: "无法读取拒绝记录", method: "getItem", error: "SecurityError" },
    { name: "无法写入拒绝记录", method: "setItem", error: "QuotaExceededError" },
  ] as const)("$name 时仍可按当前页面去重和手动申请", async ({ method, error }) => {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException("Local preference unavailable", error);
    });
    const persist = vi.fn<StorageManager["persist"]>().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    stubBrowserStorage({ persisted: async () => false, persist });
    const storage = await import("@/shared/storage/browser-storage-persistence");
    const { hasStorageFailure } = await import("@/shared/storage/storage-failure");

    await expect(storage.requestBrowserStoragePersistence("automatic")).resolves.toBe("unprotected");
    await expect(storage.requestBrowserStoragePersistence("automatic")).resolves.toBe("unprotected");
    expect(persist).toHaveBeenCalledOnce();
    await expect(storage.requestBrowserStoragePersistence("manual")).resolves.toBe("protected");
    expect(persist).toHaveBeenCalledTimes(2);
    expect(hasStorageFailure()).toBe(false);
  });

  it.each([
    { name: "缺少 StorageManager", api: undefined },
    { name: "缺少申请方法", api: { persisted: async () => false } },
  ])("$name 时显示不可用", async ({ api }) => {
    stubBrowserStorage(api);
    const storage = await import("@/shared/storage/browser-storage-persistence");

    await expect(storage.queryBrowserStoragePersistence()).resolves.toBe("unavailable");
    await expect(storage.requestBrowserStoragePersistence("automatic")).resolves.toBe("unavailable");
    await expect(storage.requestBrowserStoragePersistence("manual")).resolves.toBe("unavailable");
    expect(storage.getBrowserStoragePersistenceStatus()).toBe("unavailable");
  });

  it("浏览器阻止访问存储属性时仍返回不可用状态", async () => {
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      get: () => { throw new DOMException("Storage access denied", "SecurityError"); },
    });
    const storage = await import("@/shared/storage/browser-storage-persistence");

    await expect(storage.queryBrowserStoragePersistence()).resolves.toBe("unavailable");
    await expect(storage.requestBrowserStoragePersistence("manual")).resolves.toBe("unavailable");
    expect(storage.getBrowserStoragePersistenceStatus()).toBe("unavailable");
  });

  it("妥善处理浏览器查询抛错和授权请求拒绝", async () => {
    stubBrowserStorage({
      persisted: () => { throw new DOMException("Storage query failed", "SecurityError"); },
      persist: () => Promise.reject(new DOMException("Storage request failed", "NotAllowedError")),
    });
    const storage = await import("@/shared/storage/browser-storage-persistence");

    await expect(storage.queryBrowserStoragePersistence()).resolves.toBe("unavailable");
    await expect(storage.requestBrowserStoragePersistence("automatic")).resolves.toBe("unavailable");
    await expect(storage.requestBrowserStoragePersistence("manual")).resolves.toBe("unavailable");
    expect(storage.getBrowserStoragePersistenceStatus()).toBe("unavailable");
  });

  it("打开嵌入页面不发起自动申请", async () => {
    const persist = vi.fn<StorageManager["persist"]>().mockResolvedValue(true);
    stubBrowserStorage({ persisted: async () => false, persist });
    const [{ createAppTestHost }, { createWorkspaceState }, { createRegistryContract }] = await Promise.all([
      import("@/tests/helpers/app-test-workspace"),
      import("@/domain/document/workspace-state"),
      import("@/registry"),
    ]);
    const app = createAppTestHost({
      state: createWorkspaceState(),
      registry: createRegistryContract(),
      app: null,
      editor: null,
      render: null,
      simulation: null,
      sync: null,
      audio: null,
      blueprintPlanner: null,
    }, { mode: "embed" });
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(persist).not.toHaveBeenCalled();
    } finally {
      app.dispose();
    }
  });

  it("无蓝图的工作台打开即申请保护，等待和拒绝均不影响保存", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    const permission = createPendingPermission();
    const persist = vi.fn<StorageManager["persist"]>().mockReturnValue(permission.request);
    stubBrowserStorage({ persisted: async () => false, persist });
    const [
      { createAppTestWorkspace },
      { createBlueprintDocument },
      { readBlueprintRecord, saveBlueprintDocument },
      { queryBrowserStoragePersistence },
      { hasStorageFailure },
      { emitStorageChange },
    ] = await Promise.all([
      import("@/tests/helpers/app-test-workspace"),
      import("@/domain/document/blueprint-document"),
      import("@/shared/storage/blueprint-storage"),
      import("@/shared/storage/browser-storage-persistence"),
      import("@/shared/storage/storage-failure"),
      import("@/shared/storage/storage-change-event"),
    ]);

    const blueprint = createBlueprintDocument({
      blueprintId: "storage-protection",
      name: "本地存储保护",
      baseId: "wuling_protocol_core",
      initialGridPoint: { x: 0, y: 0 },
      entities: {},
      entityOrder: [],
      slotLinks: [],
    });
    const secondBlueprint = createBlueprintDocument({
      ...blueprint,
      blueprintId: "storage-protection-second",
      name: "拒绝授权后保存的蓝图",
    });
    const { app } = createAppTestWorkspace();
    let saving: ReturnType<typeof saveBlueprintDocument> | undefined;
    try {
      // 蓝图面板内的后续保存仍会检查保护，避免由一次性的画布提醒提前跳过该路径。
      // AI-CORRECTION 2026-12-16：自动申请改由工作台启动触发，在任何蓝图保存前验证已发起。
      await vi.waitFor(() => expect(persist).toHaveBeenCalledOnce());
      app.internalActions.setActivePanel("blueprint");

      saving = saveBlueprintDocument(blueprint);
      let savedId: string | undefined;
      void saving.then((saved) => { savedId = saved?.blueprintId; }, () => undefined);
      await vi.waitFor(() => {
        expect(persist).toHaveBeenCalledOnce();
        expect(savedId).toBe(blueprint.blueprintId);
      });
      await expect(readBlueprintRecord(blueprint.blueprintId)).resolves.toMatchObject({ name: blueprint.name });

      permission.reply(false);
      await expect(queryBrowserStoragePersistence()).resolves.toBe("unprotected");
      expect(app.mainCanvas.state.runtime.canvasToastKey).not.toBe("canvas.blueprintStorageBackup");

      app.internalActions.setActivePanel("placement");
      const change = { assetType: "blueprint" as const, assetId: blueprint.blueprintId, timestamp: Date.now() };
      emitStorageChange({ ...change, origin: "local" });
      emitStorageChange({ ...change, origin: "local", operation: "delete" });
      emitStorageChange({ ...change, origin: "remote-sync", operation: "put" });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(app.mainCanvas.state.runtime.canvasToastKey).not.toBe("canvas.blueprintStorageBackup");
      expect(persist).toHaveBeenCalledOnce();

      await expect(saveBlueprintDocument(secondBlueprint)).resolves.toMatchObject({ blueprintId: secondBlueprint.blueprintId });
      await expect(readBlueprintRecord(secondBlueprint.blueprintId)).resolves.toMatchObject({ name: secondBlueprint.name });
      await expect(readBlueprintRecord(blueprint.blueprintId)).resolves.toMatchObject({ name: blueprint.name });
      // 等待保存通知启动的异步保护检查完成后再验证申请次数。
      // AI-CORRECTION 2026-12-16：保存通知仅更新备份提醒，等提醒出现后再确认未重新发起申请。
      await vi.waitFor(() => expect(app.mainCanvas.state.runtime.canvasToastKey).toBe("canvas.blueprintStorageBackup"));
      expect(persist).toHaveBeenCalledOnce();
      expect(hasStorageFailure()).toBe(false);
    } finally {
      permission.reply(false);
      try {
        await saving;
      } finally {
        app.dispose();
      }
    }
  });
});
