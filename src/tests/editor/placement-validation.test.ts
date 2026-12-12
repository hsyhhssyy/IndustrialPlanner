import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createBlueprintDocument, type BlueprintDocument } from "@/domain/document/blueprint-document";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import {
  createWorldDocument,
  type WorldDocument,
  type WorldEntity,
} from "@/domain/document/world-document";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
import {
  buildBaseBuiltinEntityId,
  type BaseBuiltinEntityDefinition,
} from "@/domain/registry/types/base-definition";
import { PLACEMENT_BEHAVIOR_TYPE } from "@/domain/registry/types/entity-placement-behavior";
import { createRegistryContract } from "@/registry";
// AI-REMOVED 2026-10-12:
// Reason: 标签资格测试迁为结构化白名单测试。
// Trigger: 用户确认地图/区域白名单与 UI 过滤方案。
// Evidence: EntityDefinition.placementWhitelist 已成为唯一资格来源。
// Replacement: 设备 placementWhitelist 声明
// Risk: 原有草稿箱、外围和完整占地断言需要继续覆盖。
// Human Review: Required
//
// Original code:
// import { BASE_AREA_ONLY_TAG_PREFIX } from "@/shared/base-tags";


// AI-CORRECTION 2026-10-12: 几何布景保留真实地图身份，避免绕过设备白名单；面积与内置设施仍按原断言配置。
const TEST_BUILTIN_BASE_ID = "wuling_protocol_core";
const TEST_OUTER_RING_BASE_ID = "wuling_protocol_core";

function createWorkspace(): WorkspaceContract {
  return {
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
}

function createEntity(
  id: string,
  definitionId: string,
  x: number,
  y: number,
  rotation: WorldEntity["rotation"] = 0,
): WorldEntity {
  return {
    id,
    definitionId,
    position: { x, y },
    rotation,
    config: {},
    tags: [],
  };
}

function createDocumentWithEntities(
  entities: readonly WorldEntity[],
  baseId?: string,
): WorldDocument {
  return {
    ...createWorldDocument({ baseId }),
    entities: Object.fromEntries(entities.map((entity) => [entity.id, entity])),
    entityOrder: entities.map((entity) => entity.id),
  };
}

function registerBuiltinBase(
  workspace: WorkspaceContract,
  builtinEntities: readonly BaseBuiltinEntityDefinition[],
): void {
  workspace.registry.baseDefinitions = [
    ...workspace.registry.baseDefinitions.filter(definition => definition.id !== TEST_BUILTIN_BASE_ID),
    {
      id: TEST_BUILTIN_BASE_ID,
      name: "测试内置设备基地",
      // AI-REMOVED 2026-11-12:
      // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
      // Trigger: REQ-048 已授权 D1 数据模型迁移。
      // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
      // Replacement: 本对象的 areas。
      // Risk: Low；仅表达形式变更，有限空间范围不变。
      // Human Review: Required
      //
      // Original code:
      // placeableArea: { width: 40, height: 40 },
      areas: [{
        id: TEST_BUILTIN_BASE_ID,
        bounds: { minX: 0, maxX: 40, minY: 0, maxY: 40 },
        outerRing: { top: 0, right: 0, bottom: 0, left: 0 },
      }],
      // AI-REMOVED 2026-11-12:
      // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
      // Trigger: REQ-048 已授权 D1 数据模型迁移。
      // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
      // Replacement: 本对象的 areas。
      // Risk: Low；仅表达形式变更，有限空间范围不变。
      // Human Review: Required
      //
      // Original code:
      // outerRing: { top: 0, right: 0, bottom: 0, left: 0 },
      tag: "测试",
      tags: [],
      builtinEntities,
    },
  ];
}

function registerOuterRingBase(workspace: WorkspaceContract): void {
  workspace.registry.baseDefinitions = [
    ...workspace.registry.baseDefinitions.filter(definition => definition.id !== TEST_OUTER_RING_BASE_ID),
    {
      id: TEST_OUTER_RING_BASE_ID,
      name: "测试扩展范围基地",
      // AI-REMOVED 2026-11-12:
      // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
      // Trigger: REQ-048 已授权 D1 数据模型迁移。
      // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
      // Replacement: 本对象的 areas。
      // Risk: Low；仅表达形式变更，有限空间范围不变。
      // Human Review: Required
      //
      // Original code:
      // placeableArea: { width: 10, height: 10 },
      areas: [{
        id: TEST_OUTER_RING_BASE_ID,
        bounds: { minX: 0, maxX: 10, minY: 0, maxY: 10 },
        outerRing: { top: 5, right: 5, bottom: 5, left: 5 },
      }],
      // AI-REMOVED 2026-11-12:
      // Reason: 主区域和分区统一使用世界坐标 SceneAreaDefinition。
      // Trigger: REQ-048 已授权 D1 数据模型迁移。
      // Evidence: areas 保留原 ID、尺寸、名牌和外圈。
      // Replacement: 本对象的 areas。
      // Risk: Low；仅表达形式变更，有限空间范围不变。
      // Human Review: Required
      //
      // Original code:
      // outerRing: { top: 5, right: 5, bottom: 5, left: 5 },
      tag: "测试",
      tags: [],
    },
  ];
}

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("placement validation", () => {
  it("renders agricultural fences without persisting them and preserves both gates", () => {
    const workspace = createWorkspace();
    const editor = createEditorTestHost(workspace);
    editor.internalDocument.setSnapshot(createDocumentWithEntities([
      createEntity("on-fence", "belt_straight_1x1", -1, 10),
      createEntity("west-gate", "belt_straight_1x1", -1, 35),
      createEntity("south-gate", "belt_straight_1x1", 20, 44),
    ], "wuling_agricultural_land"));
    // AI-CORRECTION 2026-10-17: 3 个用户实体加两地 74 件只读围栏；持久化实体数仍保持原要求。
    // AI-CORRECTION 2026-10-28: 两台内置自动农植机使只读实体增至 76；3 个用户实体合计 79。
    expect(editor.queries.listEntities()).toHaveLength(79);
    expect(Object.keys(editor.document.getSnapshot().entities)).toHaveLength(3);
    expect(editor.queries.getEntityPlacementValidation("on-fence").reasons.map((reason) => reason.code))
      .toContain("overlap");
    for (const id of ["west-gate", "south-gate"]) {
      expect(editor.queries.getEntityPlacementValidation(id).reasons.map((reason) => reason.code))
        .not.toContain("overlap");
    }
  });

  it("registers default placement behavior on every entity definition", () => {
    const registry = createRegistryContract();

    expect(registry.entityDefinitions.every((definition) =>
      definition.placementBehaviors.some((behavior) =>
        behavior.type === PLACEMENT_BEHAVIOR_TYPE.defaultPlacement,
      ),
    )).toBe(true);
  });

  it("caches ordered placement reasons and keeps invalid placement placeable", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("existing-machine", "grinder_1", -1, 0),
      createEntity("outside-belt", "belt_straight_1x1", -1, 0),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement],
    ).toEqual(["existing-machine", "outside-belt"]);
    expect(
      editorHost.queries.getEntityPlacementValidation("outside-belt").reasons.map((reason) =>
        reason.code,
      ),
    ).toEqual(["outside-base", "overlap"]);
    expect(
      editorHost.queries.getEntityPlacementValidation("outside-belt").canPlace,
    ).toBe(false);

    editorHost.actions.createSinglePlacementDraft({ definitionId: "grinder_1", centerGridPoint: { x: 0, y: 0 } });
    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];

    expect(draftId).toBeDefined();
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(draftId ?? ""),
    ).toBe(true);
    expect(editorHost.actions.applyPlacementDraft()).toBe(true);

    // 最终 ID 由 commit 时基于文档状态重新分配，不再从 draft ID 剥前缀推导。
    const finalDoc = editorHost.document.getSnapshot();
    const finalId = finalDoc.entityOrder.find(
      (id) => finalDoc.entities[id]?.definitionId === "grinder_1",
    );

    expect(finalId).toBeDefined();
    expect(
      editorHost.document.getSnapshot().entities[finalId ?? ""],
    ).toBeDefined();
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(finalId ?? ""),
    ).toBe(true);
  });

  it("allows configured devices and dedicated pipes to overlap without invalidating either device", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("belt", "belt_straight_1x1", 0, 0),
      createEntity("pipe", "pipe_straight_1x1", 0, 0),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    expect(editorHost.state.collections[EntityCollectionType.invalidPlacement]).toEqual([]);
    expect(editorHost.queries.getEntityPlacementValidation("belt").canPlace).toBe(true);
    expect(editorHost.queries.getEntityPlacementValidation("pipe").canPlace).toBe(true);
  });

  it.each(createRegistryContract().entityDefinitions
    .filter((definition) => definition.tags.includes("AcceptsIrrigation"))
    .map((definition) => definition.id))(
    "%s 允许管道节和管道准入口覆盖，支持先放田块或先放管道",
    (definitionId) => {
      const workspace = createWorkspace();
      const editorHost = createEditorTestHost(workspace, { persistence: "memory" });
      const plotPosition = { x: 110, y: 6 };
      const pipes = [
        createEntity("straight", "pipe_straight_1x1", 110, 6),
        createEntity("turn-cw", "pipe_turn_cw_1x1", 111, 7),
        createEntity("turn-ccw", "pipe_turn_ccw_1x1", 113, 9),
        createEntity("admission", "pipe_admission", 112, 8),
      ];

      try {
        editorHost.internalDocument.setSnapshot(createDocumentWithEntities([
          createEntity("plot", definitionId, plotPosition.x, plotPosition.y),
        ], "wuling_agricultural_land"));

        for (const pipe of pipes) {
          editorHost.actions.createSinglePlacementDraft({ definitionId: pipe.definitionId, centerGridPoint: pipe.position });
          const draftId = editorHost.state.collections[EntityCollectionType.preview][0]!;
          expect(editorHost.queries.getEntityPlacementValidation(draftId).canPlace).toBe(true);
          expect(editorHost.queries.getEntityPlacementValidation("plot").canPlace).toBe(true);
          expect(editorHost.actions.applyPlacementDraft()).toBe(true);
        }
        expect(editorHost.document.getSnapshot().entityOrder).toHaveLength(5);
        expect(editorHost.state.collections[EntityCollectionType.invalidPlacement]).toEqual([]);

        editorHost.internalDocument.setSnapshot(createDocumentWithEntities(pipes, "wuling_agricultural_land"));
        editorHost.actions.createSinglePlacementDraft({ definitionId: definitionId, centerGridPoint: { x: plotPosition.x + 1, y: plotPosition.y + 1 } });
        const draftId = editorHost.state.collections[EntityCollectionType.preview][0]!;
        expect(editorHost.queries.getEntityPlacementValidation(draftId).canPlace).toBe(true);
        expect(editorHost.actions.applyPlacementDraft()).toBe(true);
        expect(editorHost.document.getSnapshot().entityOrder).toHaveLength(5);
        expect(editorHost.state.collections[EntityCollectionType.invalidPlacement]).toEqual([]);
      } finally {
        editorHost.dispose();
      }
    },
  );

  it.each(["soil_grass_2", "grinder_1", "pipe_connector", "pipe_splitter", "pipe_converger"])(
    "田块仍拒绝与 %s 重叠",
    (definitionId) => {
      const workspace = createWorkspace();
      const editorHost = createEditorTestHost(workspace, { persistence: "memory" });

      try {
        editorHost.internalDocument.setSnapshot(createDocumentWithEntities([
          createEntity("plot", "soil_grass_1", 110, 6),
        ], "wuling_agricultural_land"));
        editorHost.actions.createSinglePlacementDraft({ definitionId: definitionId, centerGridPoint: { x: 111, y: 7 } });
        const draftId = editorHost.state.collections[EntityCollectionType.preview][0]!;
        expect(editorHost.queries.getEntityPlacementValidation(draftId).reasons.map((reason) => reason.code))
          .toContain("overlap");
      } finally {
        editorHost.dispose();
      }
    },
  );

  it("blocks single device drafts outside the base outer ring", () => {
    const workspace = createWorkspace();
    registerOuterRingBase(workspace);
    const editorHost = createEditorTestHost(workspace);

    editorHost.internalDocument.setSnapshot(createDocumentWithEntities([], TEST_OUTER_RING_BASE_ID));
    editorHost.actions.createSinglePlacementDraft({ definitionId: "grinder_1", centerGridPoint: { x: -5, y: 5 } });

    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];
    expect(draftId).toBeDefined();
    expect(
      editorHost.queries.getEntityPlacementValidation(draftId ?? "").reasons.map((reason) =>
        reason.code,
      ),
    ).toEqual(["outside-base"]);
    expect(editorHost.actions.applyPlacementDraft()).toBe(false);
    expect(editorHost.document.getSnapshot().entityOrder).toEqual([]);
  });

  it("allows dedicated pipes outside placeableArea but inside the base outer ring", () => {
    const workspace = createWorkspace();
    registerOuterRingBase(workspace);
    const editorHost = createEditorTestHost(workspace);

    editorHost.internalDocument.setSnapshot(createDocumentWithEntities([], TEST_OUTER_RING_BASE_ID));
    editorHost.actions.createSinglePlacementDraft({ definitionId: "pipe_straight_1x1", centerGridPoint: { x: -4, y: 5 } });

    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];
    expect(draftId).toBeDefined();
    expect(editorHost.queries.getEntityPlacementValidation(draftId ?? "").canPlace).toBe(true);
    expect(editorHost.actions.applyPlacementDraft()).toBe(true);
    expect(editorHost.document.getSnapshot().entityOrder).toHaveLength(1);
  });

  it("rejects pipes in the removed draft box area and former gap", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDocumentWithEntities([
      createEntity("subarea-pipe", "pipe_straight_1x1", -50, -50),
      createEntity("gap-pipe", "pipe_straight_1x1", -30, -30),
    ], "draft_box"));

    expect(editorHost.queries.getEntityPlacementValidation("subarea-pipe").reasons.map((reason) =>
      reason.code,
    )).toContain("outside-base");
    expect(editorHost.queries.getEntityPlacementValidation("gap-pipe").reasons.map((reason) =>
      reason.code,
    )).toContain("outside-base");
  });

  it("keeps core-only buildings out of the removed area", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDocumentWithEntities([
      createEntity("core-only", "log_hongs_bus", -50, -50),
    ], "draft_box"));

    expect(editorHost.queries.getEntityPlacementValidation("core-only").reasons.map((reason) =>
      reason.code,
    )).toContain("outside-base");
  });

  it("restricts a building whitelist to its named subarea", () => {
    const workspace = createWorkspace();
    workspace.registry.baseDefinitions = workspace.registry.baseDefinitions.map((definition) =>
      definition.id === "draft_box"
        ? {
          ...definition,
          // AI-REMOVED 2026-11-12:
          // Reason: 旧基地字段由统一 areas 空间模型取代。
          // Trigger: REQ-048 已确认 D1 接口变化。
          // Evidence: 原区域身份和有限边界按世界坐标迁移。
          // Replacement: areas 中保留主区域并新增有限负坐标区域
          // Risk: Low；原断言行为继续覆盖。
          // Human Review: Required
          // Original code:
          //           subAreas: [{
          //             id: "test_upper_left",
          //             position: { x: -60, y: -60 },
          //             placeableArea: { width: 0, height: 0 },
          //             outerRing: { top: 20, right: 20, bottom: 20, left: 20 },
          //           }],
          areas: [...definition.areas, {
            id: "test_upper_left",
            bounds: { minX: -80, maxX: -40, minY: -80, maxY: -40 },
            outerRing: { top: 0, right: 0, bottom: 0, left: 0 },
          }],
        }
        : definition
    );
    workspace.registry.entityDefinitions = workspace.registry.entityDefinitions.map((definition) =>
      definition.id === "pipe_straight_1x1"
        ? {
          ...definition,
// AI-REMOVED 2026-10-12:
// Reason: 标签资格测试迁为结构化白名单测试。
// Trigger: 用户确认地图/区域白名单与 UI 过滤方案。
// Evidence: EntityDefinition.placementWhitelist 已成为唯一资格来源。
// Replacement: 下方 placementWhitelist 属性
// Risk: 原有草稿箱、外围和完整占地断言需要继续覆盖。
// Human Review: Required
//
// Original code:
//           tags: [...definition.tags, `${BASE_AREA_ONLY_TAG_PREFIX}test_upper_left`],
          placementWhitelist: [{ baseId: "draft_box", areaIds: ["test_upper_left"] }],
        }
        : definition
    );
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDocumentWithEntities([
      createEntity("subarea-pipe", "pipe_straight_1x1", -50, -50),
      createEntity("main-pipe", "pipe_straight_1x1", 10, 10),
    ], "draft_box"));

    expect(editorHost.queries.getEntityPlacementValidation("subarea-pipe").canPlace).toBe(true);
    expect(editorHost.queries.getEntityPlacementValidation("main-pipe").reasons.map((reason) =>
      reason.code,
    )).toContain("outside-base");
  });

  it("keeps 1x1 overlap invalid so the renderer can show only the red frame", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("belt", "belt_straight_1x1", 0, 0),
      createEntity("machine", "grinder_1", 0, 0),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains("belt"),
    ).toBe(true);
    expect(
      editorHost.queries.getEntityPlacementValidation("belt").reasons.map((reason) =>
        reason.code,
      ),
    ).toEqual(["overlap"]);
  });

  it("lists base builtin entities for rendering and invalidates only overlapping document entities", () => {
    const workspace = createWorkspace();
    const builtinEntityId = buildBaseBuiltinEntityId({
      baseId: TEST_BUILTIN_BASE_ID,
      builtinEntityId: "source",
    });
    registerBuiltinBase(workspace, [
      {
        id: "source",
        definitionId: "log_hongs_bus_source",
        position: { x: 0, y: 0 },
        rotation: 0,
      },
    ]);
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("overlapping-machine", "grinder_1", 0, 0),
    ], TEST_BUILTIN_BASE_ID);

    editorHost.internalDocument.setSnapshot(document);

    expect(editorHost.document.getSnapshot().entities[builtinEntityId]).toBeUndefined();
    expect(editorHost.queries.listEntities().map((entity) => entity.id)).toContain(
      builtinEntityId,
    );
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement],
    ).toEqual(["overlapping-machine"]);
    expect(
      editorHost.queries.getEntityPlacementValidation("overlapping-machine").reasons.map(
        (reason) => reason.code,
      ),
    ).toEqual(["overlap"]);
    expect(editorHost.queries.getEntityPlacementValidation(builtinEntityId).canPlace).toBe(true);
  });

  it("uses base builtin warehouse bus sources when validating document bus segments", () => {
    const workspace = createWorkspace();
    registerBuiltinBase(workspace, [
      {
        id: "source",
        definitionId: "log_hongs_bus_source",
        position: { x: 0, y: 0 },
        rotation: 0,
      },
    ]);
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("segment", "log_hongs_bus", 4, 1),
      // AI-CORRECTION 2026-06-06: 仓库存货口旋转 180°（已撤销），rot 恢复为 0。
      // AI-CORRECTION 2026-06-13: 存货口改用 mustConnectToHubViaOppositePortEdge，
      // rotation=0 端口朝N→对边S，需将 loader 放在 segment 上方使其 S 边贴段。
      createEntity("loader", "loader_1", 4, 0),
      createEntity("isolated-unloader", "unloader_1", 20, 20),
    ], TEST_BUILTIN_BASE_ID);

    editorHost.internalDocument.setSnapshot(document);

    expect(editorHost.queries.getEntityPlacementValidation("segment").canPlace).toBe(true);
    expect(editorHost.queries.getEntityPlacementValidation("loader").canPlace).toBe(true);
    expect(
      editorHost.queries.getEntityPlacementValidation("isolated-unloader").reasons.map(
        (reason) => reason.code,
      ),
    ).toEqual(["warehouse-bus-disconnected"]);
  });

  it("uses configured base builtin warehouse bus segments as connection seeds", () => {
    const workspace = createWorkspace();
    registerBuiltinBase(workspace, [
      {
        id: "seed-segment",
        definitionId: "log_hongs_bus",
        position: { x: 0, y: 0 },
        rotation: 90,
        config: { warehouseBusSeed: true },
      },
    ]);
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("extension-segment", "log_hongs_bus", 8, 0, 90),
      createEntity("unloader", "unloader_1", 10, 4),
      createEntity("isolated-unloader", "unloader_1", 20, 20),
    ], TEST_BUILTIN_BASE_ID);

    editorHost.internalDocument.setSnapshot(document);

    expect(editorHost.queries.getEntityPlacementValidation("extension-segment").canPlace).toBe(true);
    expect(editorHost.queries.getEntityPlacementValidation("unloader").canPlace).toBe(true);
    expect(
      editorHost.queries.getEntityPlacementValidation("isolated-unloader").reasons.map(
        (reason) => reason.code,
      ),
    ).toEqual(["warehouse-bus-disconnected"]);
  });

  it("resolves base builtin device ports as logistics endpoints", () => {
    const workspace = createWorkspace();
    const builtinEntityId = buildBaseBuiltinEntityId({
      baseId: TEST_BUILTIN_BASE_ID,
      builtinEntityId: "storage",
    });
    registerBuiltinBase(workspace, [
      {
        id: "storage",
        definitionId: "storager_1",
        position: { x: 0, y: 0 },
        rotation: 0,
      },
    ]);
    const editorHost = createEditorTestHost(workspace);

    editorHost.internalDocument.setSnapshot(createDocumentWithEntities([], TEST_BUILTIN_BASE_ID));

    const endpoint = editorHost.queries.findLogisticsDraftEndpointAtGridPoint(
      { x: 1, y: 0 },
      "belt",
    );

    expect(endpoint).toMatchObject({
      type: "device-port",
      entityId: builtinEntityId,
      portDirection: "output",
    });
    expect(editorHost.actions.createLogisticsDraftStart({
      kind: "belt",
      source: {
        type: "device",
        entityId: builtinEntityId,
        pointerGridPoint: { x: 1, y: 0 },
      },
    }).sourceEntityId).toBe(builtinEntityId);
  });

  it("validates warehouse bus connection by footprint edge adjacency", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("source", "log_hongs_bus_source", 0, 0),
      createEntity("segment", "log_hongs_bus", 4, 1),
      // AI-CORRECTION 2026-06-06: 仓库存货口旋转 180°（已撤销），rot 恢复为 0。
      // AI-CORRECTION 2026-06-13: 存货口改用 mustConnectToHubViaOppositePortEdge，
      // rotation=0 端口朝N→对边S，需将 loader 放在 segment 上方使其 S 边贴段。
      createEntity("loader", "loader_1", 4, 0),
      createEntity("isolated-unloader", "unloader_1", 20, 20),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    expect(editorHost.queries.getEntityPlacementValidation("segment").canPlace).toBe(true);
    expect(editorHost.queries.getEntityPlacementValidation("loader").canPlace).toBe(true);
    expect(
      editorHost.queries.getEntityPlacementValidation("isolated-unloader").reasons.map((reason) =>
        reason.code,
      ),
    ).toEqual(["warehouse-bus-disconnected"]);
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement],
    ).toEqual(["isolated-unloader"]);
  });

  // ---- 物流设备放置替换 (同族替换) ----

  it("allows placement-draft over same-family belt logistics device without overlap error", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("existing-belt", "belt_straight_1x1", 5, 5),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    // 在相同位置放置 item_log_connector（同族 BeltFamily）
    editorHost.actions.createSinglePlacementDraft({ definitionId: "log_connector", centerGridPoint: { x: 5, y: 5 } });
    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];

    expect(draftId).toBeDefined();
    // 预览 draft 不应在 invalidPlacement 中
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(draftId ?? ""),
    ).toBe(false);
    // 原有 belt 也不应在 invalidPlacement 中（被替换放行）
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains("existing-belt"),
    ).toBe(false);
  });

  it("allows placement-draft over same-family pipe logistics device without overlap error", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("existing-pipe", "pipe_straight_1x1", 3, 3),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    // 在相同位置放置 item_pipe_connector（同族 PipeFamily）
    editorHost.actions.createSinglePlacementDraft({ definitionId: "pipe_connector", centerGridPoint: { x: 3, y: 3 } });
    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];

    expect(draftId).toBeDefined();
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(draftId ?? ""),
    ).toBe(false);
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains("existing-pipe"),
    ).toBe(false);
  });

  it("replaces existing same-family belt entity on applyPlacementDraft", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("belt-to-replace", "belt_straight_1x1", 5, 5),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    editorHost.actions.createSinglePlacementDraft({ definitionId: "log_connector", centerGridPoint: { x: 5, y: 5 } });
    expect(editorHost.actions.applyPlacementDraft()).toBe(true);

    const finalDoc = editorHost.document.getSnapshot();

    // 旧 belt 被删除
    expect(finalDoc.entities["belt-to-replace"]).toBeUndefined();
    // 新 connector 存在
    const connectorEntity = Object.values(finalDoc.entities).find(
      (entity) => entity.definitionId === "log_connector",
    );
    expect(connectorEntity).toBeDefined();
    expect(connectorEntity?.position).toEqual({ x: 5, y: 5 });
  });

  it("replaces existing same-family pipe entity on applyPlacementDraft", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("pipe-to-replace", "pipe_straight_1x1", 3, 3),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    editorHost.actions.createSinglePlacementDraft({ definitionId: "pipe_connector", centerGridPoint: { x: 3, y: 3 } });
    expect(editorHost.actions.applyPlacementDraft()).toBe(true);

    const finalDoc = editorHost.document.getSnapshot();

    expect(finalDoc.entities["pipe-to-replace"]).toBeUndefined();
    const connectorEntity = Object.values(finalDoc.entities).find(
      (entity) => entity.definitionId === "pipe_connector",
    );
    expect(connectorEntity).toBeDefined();
    expect(connectorEntity?.position).toEqual({ x: 3, y: 3 });
  });

  it("allows same-family logistics-to-logistics replacement (connector over splitter)", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("my-splitter", "log_splitter", 5, 5),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    editorHost.actions.createSinglePlacementDraft({ definitionId: "log_connector", centerGridPoint: { x: 5, y: 5 } });
    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];

    expect(draftId).toBeDefined();
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(draftId ?? ""),
    ).toBe(false);
    expect(editorHost.actions.applyPlacementDraft()).toBe(true);

    const finalDoc = editorHost.document.getSnapshot();
    expect(finalDoc.entities["my-splitter"]).toBeUndefined();
    expect(
      Object.values(finalDoc.entities).some((e) => e.definitionId === "log_connector"),
    ).toBe(true);
  });

  it.each([
    ["log_admission", "belt_straight_1x1"],
    ["pipe_admission", "pipe_straight_1x1"],
  ])("移动 %s 到同族物流段时标记重叠，提交后保留两者的无效状态", (admissionId, segmentId) => {
    const editor = createEditorTestHost(createWorkspace(), { persistence: "memory" });
    const originalPosition = { x: 5, y: 5 };
    const occupiedPosition = { x: 7, y: 5 };
    try {
      editor.internalDocument.setSnapshot(createDocumentWithEntities([
        createEntity("admission", admissionId, originalPosition.x, originalPosition.y),
        createEntity("segment", segmentId, occupiedPosition.x, occupiedPosition.y),
      ], "wuling_protocol_core"));
      editor.actions.addToCollection({ collectionType: EntityCollectionType.selection, entityId: "admission" });
      editor.actions.createMoveOperationDraft();
      editor.actions.moveCollectionTo({
        collectionType: EntityCollectionType.preview,
        startGridPoint: originalPosition,
        endGridPoint: occupiedPosition,
      });
      const draftId = editor.state.collections[EntityCollectionType.preview][0]!;

      expect(editor.queries.getEntityPlacementValidation(draftId).reasons.map((reason) => reason.code)).toEqual(["overlap"]);
      expect(editor.state.collections[EntityCollectionType.invalidPlacement].contains(draftId)).toBe(true);
      expect(editor.queries.getEntityPlacementValidation("segment").canPlace).toBe(true);
      expect(editor.actions.applyMoveOerationDraft()).toBe(true);

      const { entities } = editor.document.getSnapshot();
      for (const id of ["admission", "segment"]) {
        expect(entities[id]?.position).toEqual(occupiedPosition);
        expect(editor.queries.getEntityPlacementValidation(id).reasons.map((reason) => reason.code)).toEqual(["overlap"]);
        expect(editor.state.collections[EntityCollectionType.invalidPlacement].contains(id)).toBe(true);
      }
    } finally {
      editor.dispose();
    }
  });

  it.each([
    ["log_splitter", "belt_straight_1x1"],
    ["pipe_splitter", "pipe_straight_1x1"],
  ])("多成员蓝图中的 %s 覆盖同族物流段时不享有替换豁免", (splitterId, segmentId) => {
    const editor = createEditorTestHost(createWorkspace(), { persistence: "memory" });
    const baseId = "wuling_protocol_core";
    const occupiedPosition = { x: 5, y: 5 };
    const overlappingMember = createEntity("overlapping-member", splitterId, 0, 0);
    const freeMember = createEntity("free-member", splitterId, 2, 0);
    try {
      editor.internalDocument.setSnapshot(createDocumentWithEntities([
        createEntity("segment", segmentId, occupiedPosition.x, occupiedPosition.y),
      ], baseId));
      editor.actions.createBlueprintPlacementDraft!(createBlueprintDocument({
        name: "同族物流覆盖",
        baseId,
        initialGridPoint: overlappingMember.position,
        entities: { [overlappingMember.id]: overlappingMember, [freeMember.id]: freeMember },
        entityOrder: [overlappingMember.id, freeMember.id],
        slotLinks: [],
      }), occupiedPosition);
      const [overlappingDraftId, freeDraftId] = editor.state.collections[EntityCollectionType.preview];

      expect(editor.queries.getEntityPlacementValidation(overlappingDraftId!).reasons.map((reason) => reason.code)).toEqual(["overlap"]);
      expect(editor.state.collections[EntityCollectionType.invalidPlacement].contains(overlappingDraftId!)).toBe(true);
      expect(editor.queries.getEntityPlacementValidation(freeDraftId!).canPlace).toBe(true);
      expect(editor.actions.applyPlacementDraft()).toBe(true);
      editor.actions.cancelPlacementDraft();

      const { entities, entityOrder } = editor.document.getSnapshot();
      expect(entityOrder).toHaveLength(3);
      const overlappingSplitter = Object.values(entities).find((entity) =>
        entity.definitionId === splitterId && entity.position.x === occupiedPosition.x,
      );
      expect(overlappingSplitter?.position).toEqual(occupiedPosition);
      expect(entities.segment?.position).toEqual(occupiedPosition);
      for (const id of ["segment", overlappingSplitter!.id]) {
        expect(editor.queries.getEntityPlacementValidation(id).reasons.map((reason) => reason.code)).toEqual(["overlap"]);
        expect(editor.state.collections[EntityCollectionType.invalidPlacement].contains(id)).toBe(true);
      }
    } finally {
      editor.dispose();
    }
  });

  it("allows pipe_admission placement over BeltFamily belt without overlap error", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("belt", "belt_straight_1x1", 5, 5),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    // pipe_admission 有 allowBeltOverlap，belt_straight 有 allowPipeOverlap → 放行
    editorHost.actions.createSinglePlacementDraft({ definitionId: "pipe_admission", centerGridPoint: { x: 5, y: 5 } });
    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];

    expect(draftId).toBeDefined();
    expect(editorHost.queries.getEntityPlacementValidation(draftId ?? "").canPlace).toBe(true);
  });

  it("does NOT allow pipe_connector placement over belt (regression guard)", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("belt", "belt_straight_1x1", 5, 5),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    // pipe_connector 不应有 allowBeltOverlap → 报 overlap
    editorHost.actions.createSinglePlacementDraft({ definitionId: "pipe_connector", centerGridPoint: { x: 5, y: 5 } });
    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];

    expect(draftId).toBeDefined();
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(draftId ?? ""),
    ).toBe(true);
    expect(
      editorHost.queries.getEntityPlacementValidation(draftId ?? "").reasons.map((r) => r.code),
    ).toEqual(["overlap"]);
  });

  it("does NOT allow pipe_splitter placement over belt (regression guard)", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("belt", "belt_straight_1x1", 5, 5),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    // pipe_splitter 不应有 allowBeltOverlap → 报 overlap
    editorHost.actions.createSinglePlacementDraft({ definitionId: "pipe_splitter", centerGridPoint: { x: 5, y: 5 } });
    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];

    expect(draftId).toBeDefined();
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(draftId ?? ""),
    ).toBe(true);
    expect(
      editorHost.queries.getEntityPlacementValidation(draftId ?? "").reasons.map((r) => r.code),
    ).toEqual(["overlap"]);
  });

  it("does NOT allow pipe_converger placement over belt (regression guard)", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("belt", "belt_straight_1x1", 5, 5),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    // pipe_converger 不应有 allowBeltOverlap → 报 overlap
    editorHost.actions.createSinglePlacementDraft({ definitionId: "pipe_converger", centerGridPoint: { x: 5, y: 5 } });
    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];

    expect(draftId).toBeDefined();
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(draftId ?? ""),
    ).toBe(true);
    expect(
      editorHost.queries.getEntityPlacementValidation(draftId ?? "").reasons.map((r) => r.code),
    ).toEqual(["overlap"]);
  });

  it("does NOT allow replacement when draft is placed on non-family entity", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("machine", "grinder_1", 5, 5),
    ]);

    editorHost.internalDocument.setSnapshot(document);

    editorHost.actions.createSinglePlacementDraft({ definitionId: "log_connector", centerGridPoint: { x: 5, y: 5 } });
    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];

    expect(draftId).toBeDefined();
    // grinder 没有 BeltFamily / PipeFamily，仍报 overlap
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(draftId ?? ""),
    ).toBe(true);
    expect(
      editorHost.queries.getEntityPlacementValidation(draftId ?? "").reasons.map((r) => r.code),
    ).toEqual(["overlap"]);
  });

  it("removes slotLinks pointing to replaced entity on applyPlacementDraft", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDocumentWithEntities([
      createEntity("belt-to-replace", "belt_straight_1x1", 5, 5),
    ]);

    // 手动写入指向该 belt 的 slotLink
    editorHost.internalDocument.setSnapshot({
      ...document,
      slotLinks: [
        {
          id: "link-1",
          linkType: "share-all",
          source: { entityId: "belt-to-replace", storageSlotGroupId: "g", slotId: "s" },
          target: { entityId: "other-entity", storageSlotGroupId: "g2", slotId: "s2" },
        },
      ],
    });

    editorHost.actions.createSinglePlacementDraft({ definitionId: "log_connector", centerGridPoint: { x: 5, y: 5 } });
    expect(editorHost.actions.applyPlacementDraft()).toBe(true);

    const finalDoc = editorHost.document.getSnapshot();

    expect(finalDoc.entities["belt-to-replace"]).toBeUndefined();
    // slotLink 指向被替换实体，应被移除
    expect(finalDoc.slotLinks).toHaveLength(0);
  });

  it("normalizes a blueprint protocol core to the target base core before placement", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const existingCore = createEntity("existing-core", "sp_sub_hub_1", 0, 0);
    editorHost.internalDocument.setSnapshot(
      createDocumentWithEntities([existingCore], "valley4_infra_outpost"),
    );
    const blueprintCore = createEntity("blueprint-core", "sp_hub_1", 0, 0);
    const blueprint: BlueprintDocument = {
      schemaVersion: 6,
      blueprintId: "protocol-core-placement",
      version: "1",
      name: "协议核心放置",
      description: "",
      baseId: "wuling_protocol_core",
      initialGridPoint: { x: 0, y: 0 },
      entities: { [blueprintCore.id]: blueprintCore },
      entityOrder: [blueprintCore.id],
      slotLinks: [],
      regions: [],
      createdAt: "2026-09-18T00:00:00.000Z",
      updatedAt: "2026-09-18T00:00:00.000Z",
    };

    editorHost.actions.createBlueprintPlacementDraft?.(blueprint, { x: 10, y: 10 });

    const draftId = editorHost.state.collections[EntityCollectionType.preview][0];
    expect(editorHost.internalState.drafts.find((draft) => draft.id === draftId)?.definitionId)
      .toBe("sp_sub_hub_1");
    expect(editorHost.actions.applyPlacementDraft()).toBe(true);
    const protocolCores = Object.values(editorHost.document.getSnapshot().entities)
      .filter((entity) => workspace.registry.queries.isProtocolCore(entity.definitionId));
    expect(protocolCores).toHaveLength(1);
    expect(protocolCores[0]?.definitionId).toBe("sp_sub_hub_1");
  });
});
