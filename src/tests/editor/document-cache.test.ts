import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEditorTestHost, createAppTestWorkspace } from "../helpers/app-test-workspace";
import type { EditorDocumentRepositoryOptions } from "@/editor/document-repository";
import { createFakeIndexedDbFactory } from "../shared/fake-indexed-db";

beforeEach(() => { vi.stubGlobal("indexedDB", createFakeIndexedDbFactory()); });
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("首次仿真宿主装配前按当前地区预载基地文档，切区后保存完成再释放缓存", async () => {
  const initial = createAppTestWorkspace();
  let app = initial.app;
  let release = () => {};
  await app.regionalSettings.hydrate();
  expect(app.regionalSettings.multiBaseEnabled).toBe(false);
  let editor = createEditorTestHost(initial.workspace);
  try {
    await editor.internalDocuments.ready();
    expect(initial.workspace.simulation).toBeNull();
    const current = editor.document.getSnapshot().baseId;
    const tag = initial.workspace.registry.baseDefinitions.find(base => base.id === current)!.tag;
    const bases = initial.workspace.registry.baseDefinitions.filter(base => base.tag === tag).map(base => base.id).sort();
    const cached = () => editor.internalDocuments.snapshots().map(snapshot => snapshot.baseId).sort();
    expect(app.state.settings.regionalMultiBaseEnabled).toBe(false);
    app.regionalSettings.setMultiBaseEnabled(true);
    expect(app.state.settings.regionalMultiBaseEnabled).toBe(true);
    await vi.waitFor(() => expect(cached()).toEqual(bases));
    await editor.internalDocuments.flush();

    const options = (editor.internalDocuments as unknown as { options: EditorDocumentRepositoryOptions }).options;
    const read = options.read, write = options.write;
    const reads: string[] = [];
    let saveStarted = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    // 与原 E2E 相同，仅在真实 I/O 边界延迟首轮写入并记录读取。
    Object.assign(options, {
      read: async (baseId: string) => { reads.push(baseId); return read(baseId); },
      write: async (...args: Parameters<typeof write>) => {
        if (!saveStarted) { saveStarted = true; await gate; }
        return write(...args);
      },
    });
    editor.actions.writeDocumentSettings({ powerMode: "real" });
    await vi.waitFor(() => expect(saveStarted).toBe(true));
    const sibling = bases.find(baseId => baseId !== current)!;
    expect(sibling).toBeDefined();
    await editor.actions.loadLatestBaseDocument(sibling);
    await editor.actions.loadLatestBaseDocument(current);
    expect(reads).toEqual([]);
    expect(editor.document.getSnapshot().documentSettings.powerMode).toBe("real");

    const otherRegion = "valley4_protocol_core";
    expect(await editor.actions.loadLatestBaseDocument(otherRegion)).toBe(true);
    expect(app.state.settings.regionalMultiBaseEnabled).toBe(true);
    const otherTag = initial.workspace.registry.baseDefinitions.find(base => base.id === otherRegion)!.tag;
    const otherBases = initial.workspace.registry.baseDefinitions
      .filter(base => base.tag === otherTag).map(base => base.id).sort();
    expect(cached()).toEqual(expect.arrayContaining(bases));
    release();
    await editor.internalDocuments.flush();
    await vi.waitFor(() => expect(cached()).toEqual(otherBases));
    const persisted = await editor.queries.readLatestBaseDocuments([current]);
    expect(persisted[0]?.documentSettings.powerMode).toBe("real");
    app.regionalSettings.setMultiBaseEnabled(false);
    expect(app.state.settings.regionalMultiBaseEnabled).toBe(false);
    await vi.waitFor(() => expect(cached()).toEqual([otherRegion]));
    app.regionalSettings.setMultiBaseEnabled(true);
    expect(app.state.settings.regionalMultiBaseEnabled).toBe(true);
    await vi.waitFor(() => expect(cached()).toEqual(otherBases));
    await vi.waitFor(async () => {
      const entries = await app.regionalSettings.createSyncSource().listLocal();
      expect(entries[0]?.value).toMatchObject({ multiBaseEnabled: true });
    });
    editor.dispose(); app.dispose();

    const restored = createAppTestWorkspace();
    app = restored.app;
    await app.regionalSettings.hydrate();
    expect(app.regionalSettings.multiBaseEnabled).toBe(true);
    editor = createEditorTestHost(restored.workspace);
    await editor.internalDocuments.ready();
    expect(restored.workspace.simulation).toBeNull();
    const restoredCurrent = editor.document.getSnapshot().baseId;
    const restoredTag = restored.workspace.registry.baseDefinitions
      .find(base => base.id === restoredCurrent)!.tag;
    const restoredBases = restored.workspace.registry.baseDefinitions
      .filter(base => base.tag === restoredTag).map(base => base.id).sort();
    await vi.waitFor(() => expect(editor.internalDocuments.snapshots().map(snapshot => snapshot.baseId).sort())
      .toEqual(restoredBases));
    expect(await editor.actions.loadLatestBaseDocument(current)).toBe(true);
    await editor.internalDocuments.flush();
    expect(editor.document.getSnapshot().baseId).toBe(current);
    expect(editor.document.getSnapshot().documentSettings.powerMode).toBe("real");
  } finally {
    release();
    await editor.internalDocuments.flush();
    editor.dispose();
    app.dispose();
  }
});

// AI-CORRECTION 2026-12-06: 多基地预载仍由持久化地区选择控制。初始选择 false 时先等 Editor 首个文档 ready，再无文档编辑地切换 true，验证 AppHost reaction 触发同地区预载；恢复时先 hydrate，再装配 Editor。

// AI-REMOVED 2026-12-05:
// Reason: 地区文档缓存不再通过多基地设置开关启停。
// Trigger: 用户要求支持地图多基地恒开启并移除开关。
// Evidence: 首次 Editor 文档发布时 AppHost 按地图引擎路由派生资格；跨地区切换释放旧地区缓存。
// Replacement: 上方在 createSimulationHost 之前检查地区预载，并在切区后检查保存与释放。
// Risk: Low
// Human Review: Required
//
// Original code:
// runInAction(() => { regionalSimulationUiState.experimentalEnabled = true; });
// app.regionalSettings.setMultiBaseEnabled(true);
// const current = editor.document.getSnapshot().baseId;
// const tag = initial.workspace.registry.baseDefinitions.find(base => base.id === current)!.tag;
// const bases = initial.workspace.registry.baseDefinitions.filter(base => base.tag === tag).map(base => base.id).sort();
// await vi.waitFor(() => expect(cached()).toEqual(bases));
// await editor.actions.loadLatestBaseDocument(other);
// await editor.actions.loadLatestBaseDocument(current);
// app.regionalSettings.setMultiBaseEnabled(false);
// expect(app.state.settings.regionalMultiBaseEnabled).toBe(false);
// release();
// await vi.waitFor(() => expect(cached()).toEqual([current]));
