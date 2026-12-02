// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  listModuleBalancingCustomModuleEntries,
  loadModuleBalancingState,
  moduleBalancingEdits,
  normalizeRemoteModuleCanvas,
  normalizeModuleBalancingState,
  saveModuleBalancingState,
  writeModuleBalancingCustomModuleEntry,
} from "@/app/storage/module-balancing-storage";
import { settleOrangeLocalCopy } from "@/shared/storage/orange-cloud-business-access";
import { createDefaultModuleBalancingState } from "@/app/state/state-impl";
import { createFakeIndexedDbFactory } from "../shared/fake-indexed-db";

describe("module-balancing-storage", () => {
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("仅既有画布的正文编辑允许后台处理，目录变动及增删改名等待确认", () => {
    const previous = createDefaultModuleBalancingState();
    const next = structuredClone(previous);
    const canvas = next.canvases[0]!;
    canvas.warehouseCapacity = 123;
    expect(moduleBalancingEdits(previous, next)).toMatchObject([
      { collection: "module-canvases", assetId: canvas.id, foreground: false },
    ]);
    canvas.name = "改名";
    expect(moduleBalancingEdits(previous, next)[0]?.foreground).toBe(true);
    canvas.name = previous.canvases[0]!.name;
    next.canvasFolders.push({ id: "folder", name: "目录" });
    canvas.folderId = "folder";
    expect(moduleBalancingEdits(previous, next).map(entry => entry.foreground)).toEqual([true, true]);
    next.activeCanvasId = null;
    expect(moduleBalancingEdits(next, { ...next, activeCanvasId: canvas.id })).toEqual([]);
    expect(moduleBalancingEdits(null, next).every(entry => entry.foreground)).toBe(true);
    expect(moduleBalancingEdits(next, { ...next, canvases: [] })).toMatchObject([
      { collection: "module-canvases", deleted: true, foreground: true },
    ]);
    expect(normalizeRemoteModuleCanvas(canvas)?.folderId).toBe("folder");
  });

  it("停用同步时，等待已确认副本恢复后再进行普通本地保存", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    let release!: () => void;
    settleOrangeLocalCopy(new Promise<void>(resolve => { release = resolve; }));
    try {
      const state = createDefaultModuleBalancingState();
      state.canvases[0]!.name = "普通编辑";
      const pending = saveModuleBalancingState(state);
      expect(await loadModuleBalancingState()).toBeNull();
      release();
      await pending;
      expect((await loadModuleBalancingState())?.canvases[0]?.name).toBe("普通编辑");
    } finally { release(); settleOrangeLocalCopy(Promise.resolve()); }
  });

  it("确认删除最后一张模块画布后保持空目录", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    const state = { ...createDefaultModuleBalancingState(), activeCanvasId: null, canvases: [] };
    await saveModuleBalancingState(state, { origin: "remote-sync" });
    expect((await loadModuleBalancingState())?.canvases).toEqual([]);
    expect(normalizeModuleBalancingState({}).canvases).toHaveLength(1);
  });

  it("migrates legacy single icons to an item array", () => {
    const state = normalizeModuleBalancingState({
      customModules: [{
        id: "module-legacy",
        name: "Legacy",
        color: "#4f8cff",
        iconId: "grinder_1",
        notes: "",
        inputs: [{ itemId: "item-a", perMinute: 1 }],
        outputs: [{ itemId: "item-b", perMinute: 2 }],
        sourceType: "custom",
      }],
    });

    expect(state.customModules[0]).toMatchObject({
      schemaVersion: 2,
      iconItemIds: ["item-b"],
    });
  });

  it("does not interpret a future custom module schema", () => {
    const state = normalizeModuleBalancingState({
      customModules: [{
        schemaVersion: 3,
        id: "module-future",
        name: "Future",
        color: "#4f8cff",
        iconItemIds: ["item-a"],
        notes: "",
        inputs: [],
        outputs: [{ itemId: "item-a", perMinute: 2 }],
        sourceType: "custom",
      }],
    });

    expect(state.customModules).toEqual([]);
  });

  it("persists module balancing state in IndexedDB", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const state = createDefaultModuleBalancingState();
    state.customModules.push({
      schemaVersion: 2,
      id: "module-a",
      name: "模块 A",
      color: "#4f8cff",
      iconItemIds: ["item-a", "item-b"],
      notes: "",
      folderId: null,
      inputs: [{ itemId: "item-a", perMinute: 1 }],
      outputs: [{ itemId: "item-b", perMinute: 2 }],
      sourceType: "custom",
    });

    await saveModuleBalancingState(state);

    await expect(loadModuleBalancingState()).resolves.toMatchObject({
      customModules: [{ id: "module-a", name: "模块 A" }],
    });
  });

  it("keeps custom module tombstones for WebDAV deletion sync", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    localStorage.setItem("v3-sync-provider", "webdav");

    const state = createDefaultModuleBalancingState();
    state.customModules.push({
      schemaVersion: 2,
      id: "module-a",
      name: "模块 A",
      color: "#4f8cff",
      iconItemIds: ["item-a", "item-b"],
      notes: "",
      folderId: null,
      inputs: [{ itemId: "item-a", perMinute: 1 }],
      outputs: [{ itemId: "item-b", perMinute: 2 }],
      sourceType: "custom",
    });

    await saveModuleBalancingState(state);
    await saveModuleBalancingState({
      ...state,
      customModules: [],
    });

    await expect(listModuleBalancingCustomModuleEntries()).resolves.toMatchObject([
      { id: "module-a", deletedAt: expect.any(String) },
    ]);

    await writeModuleBalancingCustomModuleEntry({
      id: "module-a",
      value: {
        schemaVersion: 2,
        id: "module-a",
        name: "模块 A restored",
        color: "#4f8cff",
        iconItemIds: ["item-a", "item-b"],
        notes: "",
        folderId: null,
        inputs: [{ itemId: "item-a", perMinute: 1 }],
        outputs: [{ itemId: "item-b", perMinute: 2 }],
        sourceType: "custom",
      },
      deletedAt: null,
    });

    await expect(listModuleBalancingCustomModuleEntries()).resolves.toMatchObject([
      {
        id: "module-a",
        deletedAt: null,
        value: { name: "模块 A restored", iconItemIds: ["item-a", "item-b"] },
      },
    ]);
  });
});
