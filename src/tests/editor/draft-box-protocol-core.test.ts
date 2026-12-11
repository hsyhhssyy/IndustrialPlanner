import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { WorldEntity } from "@/domain/document/world-document";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
import { type EditorHost } from "@/editor/editor-host";
import { createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createRegistryContract } from "@/registry";
import { createFakeIndexedDbFactory } from "../shared/fake-indexed-db";

const hosts = new Set<EditorHost>();
beforeEach(() => { localStorage.clear(); vi.stubGlobal("indexedDB", createFakeIndexedDbFactory()); });
afterEach(async () => {
  try {
    for (const host of hosts) {
      try { await host.internalDocuments.flush(); } finally { host.dispose(); }
    }
  } finally { hosts.clear(); localStorage.clear(); vi.unstubAllGlobals(); }
});

function createHost(): EditorHost {
  const workspace: WorkspaceContract = {
    state: createWorkspaceState(), registry: createRegistryContract(),
    app: null, editor: null, render: null, simulation: null, sync: null, audio: null, blueprintPlanner: null,
  };
  const host = createEditorTestHost(workspace);
  hosts.add(host);
  return host;
}

function coreIds(host: EditorHost): string[] {
  return Object.values(host.document.getSnapshot().entities)
    .filter((entity) => host.workspace.registry.queries.isProtocolCore(entity.definitionId)).map((entity) => entity.id);
}

function createBlueprintPreview(
  host: EditorHost,
  positions: readonly Pick<WorldEntity, "id" | "definitionId" | "position">[],
) {
  const entities: WorldEntity[] = positions.map((entity) => ({
    ...entity, rotation: 0, config: {}, tags: [],
  }));
  const origin = { x: 0, y: 0 };
  const blueprint = createBlueprintDocument({
    name: "协议核心放置预览",
    baseId: host.document.getSnapshot().baseId,
    initialGridPoint: origin,
    entities: Object.fromEntries(entities.map((entity) => [entity.id, entity])),
    entityOrder: entities.map((entity) => entity.id),
    slotLinks: [],
  });
  host.actions.createBlueprintPlacementDraft!(blueprint, origin);
  return host.state.collections.preview;
}

function placementReasonCodes(host: EditorHost, id: string) {
  return host.queries.getEntityPlacementValidation(id).reasons.map((reason) => reason.code);
}

async function loadPreviewBase(host: EditorHost, baseId: string) {
  await host.internalDocuments.ready();
  expect(await host.actions.loadLatestBaseDocument(baseId)).toBe(true);
}

describe("草稿箱协议核心", () => {
  it("首次创建初始化一个核心，删除后切换和启动重载都不补回，删除支持撤销与重做", async () => {
    const host = createHost();
    await host.internalDocuments.ready();
    await host.actions.loadLatestBaseDocument("draft_box");
    expect(coreIds(host)).toEqual(["protocol-core:draft_box"]);
    const initial = host.document.getSnapshot();
    host.internalDocument.setSnapshot({ ...initial, slotLinks: [{ id: "core-link", linkType: "share-all",
      source: { entityId: "protocol-core:draft_box", storageSlotGroupId: "unbuffer_w2", slotId: "slot" },
      target: { entityId: "warehouse", storageSlotGroupId: "warehouse", slotId: "item_copper_ore" } }] });
    host.actions.addToCollection({ collectionType: EntityCollectionType.selection, entityId: "protocol-core:draft_box" });
    host.actions.deleteCollection(EntityCollectionType.selection);
    expect(coreIds(host)).toEqual([]);
    expect(host.document.getSnapshot().slotLinks).toEqual([]);
    expect(host.actions.undoDocumentHistory()).toBe(true);
    expect(coreIds(host)).toEqual(["protocol-core:draft_box"]);
    expect(host.document.getSnapshot().slotLinks).toHaveLength(1);
    expect(host.actions.redoDocumentHistory()).toBe(true);
    expect(coreIds(host)).toEqual([]);
    await host.internalDocuments.flush();
    await host.actions.loadLatestBaseDocument("wuling_protocol_core");
    await host.actions.loadLatestBaseDocument("draft_box");
    expect(coreIds(host)).toEqual([]);
    await host.internalDocuments.flush();
    host.dispose(); hosts.delete(host);
    const restored = createHost();
    await restored.internalDocuments.ready();
    expect(restored.document.getSnapshot().baseId).toBe("draft_box");
    expect(coreIds(restored)).toEqual([]);
  });

  it("手动放置与重复蓝图放置累加核心，保存后保留实体、配置和连接", async () => {
    const host = createHost();
    await host.internalDocuments.ready();
    await host.actions.loadLatestBaseDocument("draft_box");
    const initialId = coreIds(host)[0]!;
    host.actions.createSinglePlacementDraft({ definitionId: "sp_hub_1", centerGridPoint: { x: 35, y: 35 } });
    expect(host.actions.applyPlacementDraft()).toBe(true);
    expect(coreIds(host)).toHaveLength(2);
    const cores = {
      primary: { id: "primary", definitionId: "sp_hub_1", position: { x: 0, y: 0 }, rotation: 0 as const,
        config: { retained: "primary" }, tags: [] },
      secondary: { id: "secondary", definitionId: "sp_sub_hub_1", position: { x: 12, y: 0 }, rotation: 180 as const,
        config: { retained: "secondary" }, tags: [] },
    };
    const blueprint = createBlueprintDocument({ name: "两种核心", baseId: "valley4_protocol_core",
      initialGridPoint: { x: 0, y: 0 }, entities: cores, entityOrder: Object.keys(cores),
      slotLinks: [{ id: "local-link", linkType: "share-all",
        source: { entityId: "primary", storageSlotGroupId: "unbuffer_w2", slotId: "slot" },
        target: { entityId: "secondary", storageSlotGroupId: "inbuffer_n2", slotId: "slot" } }],
    });
    for (const x of [70, 110]) {
      host.actions.createBlueprintPlacementDraft?.(blueprint, { x, y: 70 });
      expect(host.actions.applyPlacementDraft()).toBe(true);
    }
    expect(coreIds(host)).toHaveLength(6);
    expect(host.document.getSnapshot().entities[initialId]).toBeDefined();
    const expected = host.document.getSnapshot();
    expect(expected.slotLinks).toHaveLength(2);
    expect(Object.values(expected.entities).filter((entity) => entity.definitionId === "sp_sub_hub_1")).toHaveLength(2);
    expect(host.actions.undoDocumentHistory()).toBe(true);
    expect(coreIds(host)).toHaveLength(4);
    expect(host.actions.redoDocumentHistory()).toBe(true);
    expect(coreIds(host)).toHaveLength(6);
    await host.internalDocuments.flush();
    host.dispose(); hosts.delete(host);
    const restored = createHost();
    await restored.internalDocuments.ready();
    const document = restored.document.getSnapshot();
    expect(document.entities).toEqual(expected.entities);
    expect(document.entityOrder).toEqual(expected.entityOrder);
    expect(document.slotLinks).toEqual(expected.slotLinks);
  });

  it("普通基地继续禁止删除核心，含核心蓝图继续替换现有核心", async () => {
    const host = createHost();
    await host.internalDocuments.ready();
    const originalId = coreIds(host)[0]!;
    host.actions.addToCollection({ collectionType: EntityCollectionType.selection, entityId: originalId });
    host.actions.deleteCollection(EntityCollectionType.selection);
    expect(coreIds(host)).toEqual([originalId]);
    const source = host.document.getSnapshot().entities[originalId]!;
    host.actions.createBlueprintPlacementDraft?.(createBlueprintDocument({ name: "普通基地核心",
      baseId: host.document.getSnapshot().baseId, initialGridPoint: { x: 0, y: 0 },
      entities: { [source.id]: source }, entityOrder: [source.id], slotLinks: [],
    }), { x: 25, y: 25 });
    expect(host.actions.applyPlacementDraft()).toBe(true);
    expect(coreIds(host)).toHaveLength(1);
    expect(coreIds(host)).not.toContain(originalId);
  });
});

describe("协议核心蓝图放置预览", () => {
  it("允许核心和蓝图成员占用即将腾出的核心格，移动后仍报告已有设备的碰撞", async () => {
    const host = createHost();
    await loadPreviewBase(host, "valley4_protocol_core");
    const originalId = coreIds(host)[0]!;
    host.actions.createSinglePlacementDraft({
      definitionId: "storager_1", centerGridPoint: { x: 1, y: 10 },
    });
    expect(host.actions.applyPlacementDraft()).toBe(true);
    const [coreDraftId, beltDraftId] = createBlueprintPreview(host, [
      { id: "core", definitionId: "sp_hub_1", position: { x: 3, y: 0 } },
      { id: "belt", definitionId: "belt_straight_1x1", position: { x: 1, y: 8 } },
    ]);

    expect(placementReasonCodes(host, coreDraftId!)).not.toContain("overlap");
    expect(placementReasonCodes(host, beltDraftId!)).not.toContain("overlap");
    expect(coreIds(host)).toEqual([originalId]);

    host.actions.moveCollectionTo({
      collectionType: EntityCollectionType.preview,
      startGridPoint: { x: 0, y: 0 },
      endGridPoint: { x: 0, y: 1 },
    });
    expect(placementReasonCodes(host, beltDraftId!)).toContain("overlap");
    expect(placementReasonCodes(host, coreDraftId!)).not.toContain("overlap");

    host.actions.moveCollectionTo({
      collectionType: EntityCollectionType.preview,
      startGridPoint: { x: 0, y: 1 },
      endGridPoint: { x: 0, y: 0 },
    });
    expect(placementReasonCodes(host, beltDraftId!)).not.toContain("overlap");
    expect(host.actions.applyPlacementDraft()).toBe(true);
    expect(coreIds(host)).toHaveLength(1);
    expect(coreIds(host)).not.toContain(originalId);
    expect(Object.values(host.document.getSnapshot().entities)).toEqual(expect.arrayContaining([
      expect.objectContaining({ definitionId: "sp_hub_1", position: { x: 3, y: 0 } }),
      expect.objectContaining({ definitionId: "belt_straight_1x1", position: { x: 1, y: 8 } }),
    ]));
  });

  it("报告新核心与蓝图成员之间的实际碰撞", async () => {
    const host = createHost();
    await loadPreviewBase(host, "valley4_protocol_core");
    const [coreDraftId, beltDraftId] = createBlueprintPreview(host, [
      { id: "core", definitionId: "sp_hub_1", position: { x: 2, y: 0 } },
      { id: "belt", definitionId: "belt_straight_1x1", position: { x: 3, y: 0 } },
    ]);

    expect(placementReasonCodes(host, coreDraftId!)).toContain("overlap");
    expect(placementReasonCodes(host, beltDraftId!)).toContain("overlap");
  });

  it("蓝图不含核心时报告普通成员与现有核心的碰撞", async () => {
    const host = createHost();
    await loadPreviewBase(host, "valley4_protocol_core");
    const [beltDraftId] = createBlueprintPreview(host, [
      { id: "belt", definitionId: "belt_straight_1x1", position: { x: 1, y: 8 } },
    ]);

    expect(placementReasonCodes(host, beltDraftId!)).toContain("overlap");
  });

  it("草稿箱新增核心时保留已有核心的占地碰撞", async () => {
    const host = createHost();
    await loadPreviewBase(host, "draft_box");
    const originalId = coreIds(host)[0]!;
    const [coreDraftId, beltDraftId] = createBlueprintPreview(host, [
      { id: "core", definitionId: "sp_hub_1", position: { x: 2, y: 0 } },
      { id: "belt", definitionId: "belt_straight_1x1", position: { x: 1, y: 8 } },
    ]);

    expect(placementReasonCodes(host, coreDraftId!)).toContain("overlap");
    expect(placementReasonCodes(host, beltDraftId!)).toContain("overlap");
    expect(coreIds(host)).toEqual([originalId]);
  });

  it("蓝图核心移到基地外时恢复旧核心的占地碰撞，提交时保留旧核心", async () => {
    const host = createHost();
    await loadPreviewBase(host, "valley4_protocol_core");
    const originalId = coreIds(host)[0]!;
    const [coreDraftId, beltDraftId] = createBlueprintPreview(host, [
      { id: "core", definitionId: "sp_hub_1", position: { x: 0, y: 4 } },
      { id: "belt", definitionId: "belt_straight_1x1", position: { x: 4, y: 2 } },
    ]);

    expect(placementReasonCodes(host, coreDraftId!)).not.toContain("outside-base");
    expect(placementReasonCodes(host, beltDraftId!)).not.toContain("overlap");
    host.actions.moveCollectionTo({
      collectionType: EntityCollectionType.preview,
      startGridPoint: { x: 0, y: 0 },
      endGridPoint: { x: -1, y: 0 },
    });
    expect(placementReasonCodes(host, coreDraftId!)).toContain("outside-base");
    expect(placementReasonCodes(host, beltDraftId!)).toContain("overlap");

    expect(host.actions.applyPlacementDraft()).toBe(true);
    expect(coreIds(host)).toEqual([originalId]);
  });
});
