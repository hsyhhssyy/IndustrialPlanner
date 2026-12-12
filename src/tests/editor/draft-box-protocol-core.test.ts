import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { WorldEntity } from "@/domain/document/world-document";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
import { LOGISTICS_KIND } from "@/domain/shared/logistics";
import { type EditorHost } from "@/editor/editor-host";
import { createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createRegistryContract } from "@/registry";
import { REGIONAL_BUILDING_ID, REGIONAL_DRAFT_ID, WULING_DRAFT_ID } from "@/shared/simulation-engine";
import { createFakeIndexedDbFactory } from "../shared/fake-indexed-db";
import { loadBlueprintFromFile } from "../simulation/blueprint-test-helpers";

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

function placeRegionalTestBuilding(host: EditorHost, entityId: string, x: number) {
  host.actions.createSinglePlacementDraft({
    definitionId: REGIONAL_BUILDING_ID, entityId, centerGridPoint: { x, y: 0 },
  });
  expect(host.actions.applyPlacementDraft()).toBe(true);
}

describe("白垩洲草稿箱", () => {
  it("使用共享注册表放置建筑，保存重开后保留实例与撤销重做", async () => {
    const host = createHost();
    await loadPreviewBase(host, REGIONAL_DRAFT_ID);
    const initial = host.document.getSnapshot();
    expect(initial.entityOrder).toEqual([]);
    expect(coreIds(host)).toEqual([]);

    host.actions.createSinglePlacementDraft({
      definitionId: REGIONAL_BUILDING_ID,
      centerGridPoint: { x: 0, y: 0 },
    });
    expect(host.actions.applyPlacementDraft()).toBe(true);
    const placed = host.document.getSnapshot();
    expect(placed.entityOrder).toHaveLength(1);
    const [entityId] = placed.entityOrder;
    const building = placed.entities[entityId!];
    expect(building?.definitionId).toBe(REGIONAL_BUILDING_ID);
    await host.internalDocuments.flush();

    await loadPreviewBase(host, WULING_DRAFT_ID);
    expect(coreIds(host)).toEqual(["protocol-core:draft_box"]);
    expect(host.document.getSnapshot().entities[entityId!]).toBeUndefined();
    await loadPreviewBase(host, REGIONAL_DRAFT_ID);
    expect(host.document.getSnapshot().documentKey).toBe(initial.documentKey);
    expect(host.document.getSnapshot().entities[entityId!]).toEqual(building);
    expect(host.actions.undoDocumentHistory()).toBe(true);
    expect(host.document.getSnapshot().entityOrder).toEqual([]);
    expect(host.actions.redoDocumentHistory()).toBe(true);
    expect(host.document.getSnapshot().entities[entityId!]).toEqual(building);
  });

  it("白垩洲单个移动重叠时拒绝确认，取消后原件仍在", async () => {
    const host = createHost();
    await loadPreviewBase(host, REGIONAL_DRAFT_ID);
    placeRegionalTestBuilding(host, "building-a", 0);
    placeRegionalTestBuilding(host, "building-b", 8);
    const original = host.document.getSnapshot();

    host.actions.addToCollection({ collectionType: EntityCollectionType.selection, entityId: "building-a" });
    host.actions.createMoveOperationDraft();
    const [previewId] = host.state.collections.preview;
    expect(previewId).toBeDefined();
    host.actions.moveCollectionTo({
      collectionType: EntityCollectionType.preview, startGridPoint: { x: 0, y: 0 }, endGridPoint: { x: 8, y: 0 },
    });

    expect(placementReasonCodes(host, previewId!)).toContain("overlap");
    expect(host.actions.applyMoveOerationDraft()).toBe(false);
    expect(host.state.collections.preview).toContain(previewId);
    host.actions.cancelMoveOperationDraft();
    expect(host.state.collections.preview).toHaveLength(0);
    expect(host.state.collections.ghost).toHaveLength(0);
    expect(host.document.getSnapshot()).toEqual(original);
  });

  it("白垩洲框选和反选后可批量移动、删除并撤销重做", async () => {
    const host = createHost();
    await loadPreviewBase(host, REGIONAL_DRAFT_ID);
    placeRegionalTestBuilding(host, "building-a", 0);
    placeRegionalTestBuilding(host, "building-b", 8);
    placeRegionalTestBuilding(host, "building-c", 16);
    const original = host.document.getSnapshot();

    host.actions.setLogisticsSuppression(LOGISTICS_KIND.pipe, true);
    expect(host.state.suppressPipes).toBe(false);
    host.actions.setMarqueeRange(EntityCollectionType.marquee, { x: -4, y: -4, width: 24, height: 8 });
    host.actions.applyMarquee();
    expect([...host.state.collections.selection].sort()).toEqual(["building-a", "building-b", "building-c"]);
    host.actions.setMarqueeRange(EntityCollectionType.reverseMarquee, { x: 13, y: -4, width: 7, height: 8 });
    host.actions.applyMarquee();
    expect([...host.state.collections.selection].sort()).toEqual(["building-a", "building-b"]);

    host.actions.createMoveOperationDraft();
    expect(host.state.collections.preview).toHaveLength(2);
    host.actions.moveCollectionTo({
      collectionType: EntityCollectionType.preview, startGridPoint: { x: 0, y: 0 }, endGridPoint: { x: 0, y: 8 },
    });
    expect(host.actions.applyMoveOerationDraft()).toBe(true);
    const moved = host.document.getSnapshot();
    for (const id of ["building-a", "building-b"]) {
      const position = original.entities[id]!.position;
      expect(moved.entities[id]).toEqual({ ...original.entities[id], position: { x: position.x, y: position.y + 8 } });
    }
    expect(moved.entities["building-c"]).toEqual(original.entities["building-c"]);

    host.actions.deleteCollection(EntityCollectionType.selection);
    expect(host.document.getSnapshot().entityOrder).toEqual(["building-c"]);
    expect(host.actions.undoDocumentHistory()).toBe(true);
    expect(host.document.getSnapshot().entities).toEqual(moved.entities);
    expect(host.actions.undoDocumentHistory()).toBe(true);
    expect(host.document.getSnapshot().entities).toEqual(original.entities);
    expect(host.actions.redoDocumentHistory()).toBe(true);
    expect(host.document.getSnapshot().entities).toEqual(moved.entities);
    expect(host.actions.redoDocumentHistory()).toBe(true);
    expect(host.document.getSnapshot().entityOrder).toEqual(["building-c"]);
  });
});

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
  it.each([
    { scenario: "原位放置时替换旧核心", offsetY: 0 },
    { scenario: "新核心移出边界时保留旧核心", offsetY: -1 },
  ])("旧水坝系统蓝图$scenario，按落位结果校验分影明晦炉阵列", async ({ offsetY }) => {
    const host = createHost();
    const blueprint = loadBlueprintFromFile("public/blueprints/v1.7-wuling-ultimate-old-dam.json");
    await loadPreviewBase(host, blueprint.baseId);
    const oldCoreId = coreIds(host)[0]!;
    expect(host.queries.getEntityById(oldCoreId)).toMatchObject({
      definitionId: "sp_sub_hub_1",
      position: { x: 0, y: 0 },
    });

    host.actions.createBlueprintPlacementDraft!(blueprint, blueprint.initialGridPoint);
    const previewIds = new Set(host.state.collections[EntityCollectionType.preview]);
    const preview = host.queries.listEntities().filter(({ id }) => previewIds.has(id));
    const newCore = preview.find((entry) => entry.definitionId === "sp_sub_hub_1");
    const furnacePositions = [{ x: 8, y: 17 }, { x: 17, y: 8 }];
    const furnaceIds = furnacePositions.map(({ x, y }) => {
      const furnace = preview.find((entry) => entry.definitionId === "magic_spawner_2"
        && entry.position.x === x && entry.position.y === y);
      expect(furnace).toBeDefined();
      return furnace!.id;
    });
    const forbidden = "range-forbidden-entity";
    expect(newCore).toMatchObject({ position: { x: 56, y: 0 } });
    expect(coreIds(host)).toEqual([oldCoreId]);
    const participants = [oldCoreId, ...furnaceIds];
    for (const id of participants) {
      expect(host.queries.getEntityPlacementValidation(id).canPlace).toBe(true);
      expect(host.state.collections[EntityCollectionType.invalidPlacement]).not.toContain(id);
    }

    if (offsetY !== 0) {
      host.actions.moveCollectionTo({
        collectionType: EntityCollectionType.preview,
        startGridPoint: { x: 0, y: 0 },
        endGridPoint: { x: 0, y: offsetY },
      });
      expect(placementReasonCodes(host, newCore!.id)).toContain("outside-base");
      for (const id of participants) {
        expect(placementReasonCodes(host, id)).toContain(forbidden);
        expect(host.state.collections[EntityCollectionType.invalidPlacement]).toContain(id);
      }
    }

    expect(host.actions.applyPlacementDraft()).toBe(true);
    const committedCoreIds = coreIds(host);
    expect(committedCoreIds).toHaveLength(1);
    const committedCoreId = committedCoreIds[0]!;
    if (offsetY !== 0) {
      expect(committedCoreId).toBe(oldCoreId);
      expect(placementReasonCodes(host, oldCoreId)).toContain(forbidden);
    } else {
      expect(committedCoreId).not.toBe(oldCoreId);
      expect(host.queries.getEntityById(committedCoreId)).toMatchObject({ position: { x: 56, y: 0 } });
    }

    const committedEntities = Object.values(host.document.getSnapshot().entities);
    for (const { x, y } of furnacePositions) {
      const committed = committedEntities.find((entity) => entity.definitionId === "magic_spawner_2"
        && entity.position.x === x && entity.position.y === y + offsetY);
      expect(committed).toBeDefined();
      if (offsetY !== 0) {
        expect(placementReasonCodes(host, committed!.id)).toContain(forbidden);
      } else {
        expect(host.queries.getEntityPlacementValidation(committed!.id).canPlace).toBe(true);
      }
    }
  });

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
