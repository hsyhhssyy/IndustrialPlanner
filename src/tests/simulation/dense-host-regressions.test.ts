// AI-CORRECTION 2026-10-08: REQ-041 普通夹具空升级为 schema 7；归档注释中的 .schema6.json 路径现对应 .schema7.json，专用迁移输入保留原版。
import { loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";
import { loadBlueprintVariantFromFile } from "./blueprint-test-helpers";
import { readSimulationSnapshot } from "@/simulation/testkit";
import { describe, expect, it, vi } from "vitest";

import { createWorldDocument, type WorldDocument } from "@/domain/document/world-document";
import type { AppContract } from "@/domain/app/app-contract";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { SIMULATION_MODE } from "@/domain/shared/simulation-mode";
import { createRegistryContract } from "@/registry";
import {
  createSnapshotStore,
  type SnapshotStoreReadWrite,
} from "@/shared/snapshot/snapshot-store";
import { createSimulationHost, type SimulationHost } from "@/simulation/simulation-host";
import { createFactorioDenseRegionalDocument } from "@/simulation/factorio-dense/factorio-dense-regional-document";
import { resolveDarkPipeStatusSourceByDeviceId } from "@/simulation/projection";
// AI-REMOVED 2026-09-25:
// Reason: 关系夹具已包含在世界文档。
// Trigger: REQ-038 将关系权威迁入出口文档，Editor Action 改为异步持久化。
// Evidence: 旧测试直接调用同步 Action / App 资产，不能覆盖 IndexedDB 与后台文档。
// Replacement: normalizeWorldDocument
// Risk: 需以真实浏览器回归确认交互、互斥与关闭模式覆盖。
// Human Review: Required
// Original code:
// import { createRegionalDarkPipeLink } from "@/shared/dark-pipe-link";
import { normalizeWorldDocument } from "@/shared/storage/world-document-storage";
import regionalInletJson from "../fixtures/blueprints/simulation/dense-host-regressions/regional-inlet.world.schema7.json";
import regionalOutletJson from "../fixtures/blueprints/simulation/dense-host-regressions/regional-outlet.world.schema7.json";
import { compileSimulationTopology } from "@/simulation/topology";
import {
  FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND,
  RECIPE_PHASE_DURATION_SECONDS,
} from "@/simulation/contracts";

// AI-REMOVED 2026-09-14:
// Reason: 场景构造已批量固化为带版本的蓝图文件。
// Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
// Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
// Replacement: src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json
// Risk: Low；断言与被测动作不变。
// Human Review: Required
// Original code:
// import {
//   createBlueprint,
//   createEntity,
//   createWorldDocumentFromBlueprint,
// } from "./blueprint-test-helpers";
import { createEntity, createWorldDocumentFromBlueprint } from "./blueprint-test-helpers";
import {
  describeSimulationEngineMatrix,
  SIMULATION_ENGINE_MATRIX,
} from "./simulation-engine-matrix";

const DENSE_TIMELINE_ORIGIN_STANDARD_TICK = 1;
const DENSE_TIMELINE_STEP_STANDARD_TICKS =
  FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND * RECIPE_PHASE_DURATION_SECONDS;
const DENSE_FIRST_TRANSFER_STANDARD_TICK = DENSE_TIMELINE_ORIGIN_STANDARD_TICK;
const DENSE_SECOND_TRANSFER_STANDARD_TICK =
  DENSE_FIRST_TRANSFER_STANDARD_TICK + DENSE_TIMELINE_STEP_STANDARD_TICKS;
const DENSE_EMPTY_TRANSFER_STANDARD_TICK =
  DENSE_SECOND_TRANSFER_STANDARD_TICK + DENSE_TIMELINE_STEP_STANDARD_TICKS;
const DENSE_SECOND_TRANSFER_TIMELINE_TICK =
  (DENSE_SECOND_TRANSFER_STANDARD_TICK - DENSE_TIMELINE_ORIGIN_STANDARD_TICK)
  / DENSE_TIMELINE_STEP_STANDARD_TICKS;
const DENSE_EMPTY_TRANSFER_TIMELINE_TICK =
  (DENSE_EMPTY_TRANSFER_STANDARD_TICK - DENSE_TIMELINE_ORIGIN_STANDARD_TICK)
  / DENSE_TIMELINE_STEP_STANDARD_TICKS;

describe("ST2-RQ-023 dense host regressions", () => {
  it.each([
    { requestedEngineKind: undefined, expectedEngineKind: "factorio-dense" },
    ...SIMULATION_ENGINE_MATRIX.map((engineKind) => ({
      requestedEngineKind: engineKind,
      expectedEngineKind: engineKind,
    })),
  ])(
    "reports $expectedEngineKind as the current engine for $requestedEngineKind selection",
    ({ requestedEngineKind, expectedEngineKind }) => {
      const currentDocument = createWorldDocument({ baseId: "wuling_protocol_core" });
      const workspace = createDenseTestWorkspace({
        currentDocument,
        readLatestBaseDocuments: async (baseIds) =>
          baseIds.map((baseId) => createWorldDocument({ baseId })),
      });
      const host = createSimulationHost(
        workspace,
        requestedEngineKind === undefined
          ? { workerMode: "runtime" }
          : { engineKind: requestedEngineKind, workerMode: "runtime" },
      );

      try {
        expect(host.engineKind).toBe(expectedEngineKind);
        expect(workspace.simulation?.engineKind).toBe(expectedEngineKind);
      } finally {
        host.dispose();
      }
    },
  );

  it("materializes cross-base dark-pipe links into the dense composite document", () => {
    const currentBaseId = "wuling_protocol_core";
    const remoteBaseId = "wuling_tianwangping_aid";
// AI-REMOVED 2026-09-25:
// Reason: 跨基地链接现在来自版本化世界文档，不能作为独立 App 资产传入。
// Trigger: REQ-038 将关系权威迁入出口文档，Editor Action 改为异步持久化。
// Evidence: 旧测试直接调用同步 Action / App 资产，不能覆盖 IndexedDB 与后台文档。
// Replacement: regional-inlet.world.schema6.json / regional-outlet.world.schema6.json
// Risk: 需以真实浏览器回归确认交互、互斥与关闭模式覆盖。
// Human Review: Required
// Original code:
//     const inlet = createEntity("inlet", "udpipe_loader_1", 0, 0, 180);
//     const outlet = createEntity("outlet", "udpipe_unloader_1", 0, 0, 180);
//     const currentDocument = {
//       ...createWorldDocument({ baseId: currentBaseId }),
//       entities: { inlet },
//       entityOrder: [inlet.id],
//     };
//     const remoteDocument = {
//       ...createWorldDocument({ baseId: remoteBaseId }),
//       entities: { outlet },
//       entityOrder: [outlet.id],
//     };
//     const link = createRegionalDarkPipeLink({
//       inlet: { baseId: currentBaseId, entityId: inlet.id },
//       outlet: { baseId: remoteBaseId, entityId: outlet.id },
//     });
    const currentDocument = normalizeWorldDocument(regionalInletJson)!;
    const remoteDocument = normalizeWorldDocument(regionalOutletJson)!;
    const link = remoteDocument.slotLinks[0]!;

    const composite = createFactorioDenseRegionalDocument({
      documents: [currentDocument, remoteDocument],
      registry: createRegistryContract(),
// AI-REMOVED 2026-09-25:
// Reason: Dense 直接从文档收集关系，移除已废弃参数。
// Trigger: REQ-038 将关系权威迁入出口文档，Editor Action 改为异步持久化。
// Evidence: 旧测试直接调用同步 Action / App 资产，不能覆盖 IndexedDB 与后台文档。
// Replacement: documents 参数中的出口 slotLinks
// Risk: 需以真实浏览器回归确认交互、互斥与关闭模式覆盖。
// Human Review: Required
// Original code:
//       darkPipeLinks: [link],
    });

    expect(composite.slotLinks).toContainEqual({
      id: link.id,
      linkType: "share-all",
      source: {
        entityId: `dense-base:${remoteBaseId}:outlet`,
        storageSlotGroupId: "transport_input",
        slotId: "slot_1",
      },
      target: {
        entityId: `dense-base:${currentBaseId}:inlet`,
        storageSlotGroupId: "loader_buffer",
        slotId: "slot_1",
      },
    });
    const topology = compileSimulationTopology({
      document: composite,
      registry: createRegistryContract(),
      poweredEntityIds: new Set(),
      simulationMode: SIMULATION_MODE.regionalMultiBase,
      activeActivityIds: [],
    });
    const statusSourceByDeviceId = resolveDarkPipeStatusSourceByDeviceId(topology);
    expect(statusSourceByDeviceId.get(`device:dense-base:${currentBaseId}:inlet`))
      .toBe(`device:dense-base:${remoteBaseId}:outlet`);
    expect(statusSourceByDeviceId.get(`device:dense-base:${remoteBaseId}:outlet`))
      .toBe(`device:dense-base:${remoteBaseId}:outlet`);
  });

  describeSimulationEngineMatrix("topology refresh contract", (engineKind) => {
    it("preserves existing inventory and recipe progress when adding an unrelated building", async () => {
      // AI-REMOVED 2026-09-14:
      // Reason: 场景构造已批量固化为带版本的蓝图文件。
      // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
      // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
      // Replacement: src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json
      // Risk: Low；断言与被测动作不变。
      // Human Review: Required
      // Original code:
      // createBlueprint(
      //         `topology-add-${engineKind}`,
      //         [
      //           createEntity("pump", "water_pump_1", 0, 0, 0, {
      //             channelRecipes: { default: "r_pump_water_basic" },
      //           }),
      //           createEntity("power", "power_diffuser_1", 4, 0),
      //           createEntity("stable-storage", "storager_1", 10, 0),
      //         ],
      //       )
      const document = createWorldDocumentFromBlueprint(loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json", "scene-01", { engineKind }));
      const documentStore = createSnapshotStore(document);
      const workspace = createDenseTestWorkspace({
        currentDocument: document,
        documentStore,
        readLatestBaseDocuments: async (baseIds) =>
          baseIds.map((baseId) => createWorldDocument({ baseId })),
      });
      const host = createSimulationHost(workspace, {
        engineKind,
        workerMode: "runtime",
      });

      try {
        await host.actions.start();
        await host.actions.advancePlaybackByDeltaMs(500);
        await host.actions.patchRuntimeSlot({
          entityId: "stable-storage",
          storageGroupId: "storage_slot_1",
          slotId: "slot_1",
          itemType: "item_copper_ore",
          count: 11,
          ignoreStock: false,
        });
        const beforePump = host.queries.getDeviceRuntimeStatus("pump");
        const beforeStorage = host.queries.getDeviceRuntimeStatus("stable-storage");
        const beforeTickNumber = readSimulationSnapshot(host)?.tickNumber ?? 0;
        expect(beforePump?.channelRecipes.default).toMatchObject({
          recipeId: "r_pump_water_basic",
          state: "running",
        });
        expect(beforeStorage?.slotItems).toContainEqual(expect.objectContaining({
          storageGroupId: "storage_slot_1",
          slotId: "slot_1",
          itemType: "item_copper_ore",
          count: 11,
        }));

        const addedStorage = createEntity("added-storage", "storager_1", 14, 0, 180, {
          "storageSlotGroups[0].slots[0].initialItemType": "item_iron_ore",
          "storageSlotGroups[0].slots[0].initialCount": 3,
        });
        // AI-REMOVED 2026-09-14:
        // Reason: 场景构造已批量固化为带版本的蓝图文件。
        // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
        // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
        // Replacement: src/tests/fixtures/blueprints/collections/simulation/dense-host-regressions/index.json
        // Risk: Low；断言与被测动作不变。
        // Human Review: Required
        // Original code:
        // {
        //             ...document.entities,
        //             [addedStorage.id]: addedStorage,
        //           }
        documentStore.setSnapshot({
          ...document,
          entities: loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/collections/simulation/dense-host-regressions/index.json", "scene-01", { engineKind }).entities,
          entityOrder: [...document.entityOrder, addedStorage.id],
        });
        const refreshPromise = host.internalActions.refreshFromCurrentDocument();
        await host.actions.advancePlaybackByDeltaMs(50);
        const refresh = await refreshPromise;

        expect(refresh.status).toBe("started");
        expect(readSimulationSnapshot(host)?.tickNumber).toBeGreaterThanOrEqual(
          beforeTickNumber,
        );
        expect(host.queries.getDeviceRuntimeStatus("pump")?.channelRecipes.default)
          .toMatchObject({
            recipeId: "r_pump_water_basic",
            state: "running",
            progressSeconds: expect.any(Number),
          });
        expect(
          host.queries.getDeviceRuntimeStatus("pump")?.channelRecipes.default
            ?.progressSeconds,
        ).toBeGreaterThanOrEqual(beforePump?.channelRecipes.default?.progressSeconds ?? 0);
        expect(host.queries.getDeviceRuntimeStatus("stable-storage")?.slotItems)
          .toEqual(beforeStorage?.slotItems);
        expect(host.queries.getDeviceRuntimeStatus("added-storage")?.slotItems)
          .toContainEqual(expect.objectContaining({
            storageGroupId: "storage_slot_1",
            slotId: "slot_1",
            itemType: "item_iron_ore",
            count: 3,
          }));
      } finally {
        host.dispose();
      }
    });

    it("resets only the device whose runtime shape became incompatible", async () => {
      // AI-REMOVED 2026-09-14:
      // Reason: 场景构造已批量固化为带版本的蓝图文件。
      // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
      // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
      // Replacement: src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json
      // Risk: Low；断言与被测动作不变。
      // Human Review: Required
      // Original code:
      // createBlueprint(
      //         `topology-local-reset-${engineKind}`,
      //         [
      //           createEntity("stable-storage", "storager_1", 0, 0),
      //           createEntity("changed-storage", "storager_1", 5, 0, 0, {
      //             "storageSlotGroups[0].slots[0].initialItemType": "item_iron_ore",
      //             "storageSlotGroups[0].slots[0].initialCount": 4,
      //           }),
      //         ],
      //       )
      const document = createWorldDocumentFromBlueprint(loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json", "scene-02", { engineKind }));
      const documentStore = createSnapshotStore(document);
      const workspace = createDenseTestWorkspace({
        currentDocument: document,
        documentStore,
        readLatestBaseDocuments: async (baseIds) =>
          baseIds.map((baseId) => createWorldDocument({ baseId })),
      });
      const host = createSimulationHost(workspace, {
        engineKind,
        workerMode: "runtime",
      });

      try {
        await host.actions.start();
        await host.actions.advancePlaybackByDeltaMs(500);
        await host.actions.patchRuntimeSlot({
          entityId: "stable-storage",
          storageGroupId: "storage_slot_1",
          slotId: "slot_1",
          itemType: "item_copper_ore",
          count: 11,
          ignoreStock: false,
        });
        await host.actions.patchRuntimeSlot({
          entityId: "changed-storage",
          storageGroupId: "storage_slot_1",
          slotId: "slot_1",
          itemType: "item_copper_ore",
          count: 9,
          ignoreStock: false,
        });
        host.actions.pause();
        const beforeTickNumber = readSimulationSnapshot(host)?.tickNumber ?? 0;

        // AI-REMOVED 2026-09-14:
        // Reason: 场景构造已批量固化为带版本的蓝图文件。
        // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
        // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
        // Replacement: src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json
        // Risk: Low；断言与被测动作不变。
        // Human Review: Required
        // Original code:
        // const changedEntity = document.entities["changed-storage"]!;
        // AI-REMOVED 2026-09-14:
        // Reason: 场景构造已批量固化为带版本的蓝图文件。
        // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
        // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
        // Replacement: src/tests/fixtures/blueprints/collections/simulation/dense-host-regressions/index.json
        // Risk: Low；断言与被测动作不变。
        // Human Review: Required
        // Original code:
        // {
        //             ...document.entities,
        //             "changed-storage": {
        //               ...changedEntity,
        //               config: {
        //                 ...changedEntity.config,
        //                 "storageSlotGroups[0].slots[0].initialCount": 2,
        //               },
        //             },
        //           }
        documentStore.setSnapshot({
          ...document,
          entities: loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/collections/simulation/dense-host-regressions/index.json", "scene-02", { engineKind }).entities,
        });
        const refresh = await host.internalActions.refreshFromCurrentDocument();

        expect(refresh.status).toBe("started");
        expect(readSimulationSnapshot(host)?.tickNumber).toBe(beforeTickNumber);
        expect(host.queries.getDeviceRuntimeStatus("stable-storage")?.slotItems)
          .toContainEqual(expect.objectContaining({
            itemType: "item_copper_ore",
            count: 11,
          }));
        expect(host.queries.getDeviceRuntimeStatus("changed-storage")?.slotItems)
          .toContainEqual(expect.objectContaining({
            itemType: "item_iron_ore",
            count: 2,
          }));
      } finally {
        host.dispose();
      }
    });

    it.runIf(engineKind === "factorio-dense")(
      "preserves reserved transport recipes when an unrelated building is added",
      async () => {
      // AI-REMOVED 2026-09-14:
      // Reason: 场景构造已批量固化为带版本的蓝图文件。
      // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
      // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
      // Replacement: src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json
      // Risk: Low；断言与被测动作不变。
      // Human Review: Required
      // Original code:
      // createBlueprint(
      //         `topology-reservation-${engineKind}`,
      //         [
      //           createEntity("source-storage", "storager_1", 0, 0, 0, {
      //             "storageSlotGroups[0].slots[0].initialItemType": "item_iron_ore",
      //             "storageSlotGroups[0].slots[0].initialCount": 20,
      //           }),
      //           createEntity("belt", "belt_straight_1x1", 0, -1, 270),
      //           createEntity("sink-storage", "storager_1", 0, -4),
      //         ],
      //       )
      const document = createWorldDocumentFromBlueprint(loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json", "scene-03", { engineKind }));
      const documentStore = createSnapshotStore(document);
      const workspace = createDenseTestWorkspace({
        currentDocument: document,
        documentStore,
        readLatestBaseDocuments: async (baseIds) =>
          baseIds.map((baseId) => createWorldDocument({ baseId })),
      });
      const host = createSimulationHost(workspace, {
        engineKind,
        workerMode: "runtime",
      });

      try {
        await host.actions.start();
        await host.actions.advancePlaybackByDeltaMs(500);
        host.actions.pause();
        const beforeTickNumber = readSimulationSnapshot(host)?.tickNumber ?? 0;
        const beforeBelt = host.queries.getDeviceRuntimeStatus("belt");
        expect(beforeBelt?.channelRecipes.default).toMatchObject({
          recipeId: "belt_straight_1x1:dynamic-belt-transfer",
          state: "running",
        });
        expect(beforeBelt?.slotItems.some((slot) => slot.reserved > 0)).toBe(true);

        const addedStorage = createEntity("added-storage", "storager_1", 10, 0, 180);
        // AI-REMOVED 2026-09-14:
        // Reason: 场景构造已批量固化为带版本的蓝图文件。
        // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
        // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
        // Replacement: src/tests/fixtures/blueprints/collections/simulation/dense-host-regressions/index.json
        // Risk: Low；断言与被测动作不变。
        // Human Review: Required
        // Original code:
        // {
        //             ...document.entities,
        //             [addedStorage.id]: addedStorage,
        //           }
        documentStore.setSnapshot({
          ...document,
          entities: loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/collections/simulation/dense-host-regressions/index.json", "scene-03", { engineKind }).entities,
          entityOrder: [...document.entityOrder, addedStorage.id],
        });
        const refresh = await host.internalActions.refreshFromCurrentDocument();

        expect(refresh.status).toBe("started");
        expect(readSimulationSnapshot(host)?.tickNumber).toBe(beforeTickNumber);
        expect(host.queries.getDeviceRuntimeStatus("belt")?.channelRecipes.default)
          .toEqual(beforeBelt?.channelRecipes.default);
        expect(host.queries.getDeviceRuntimeStatus("belt")?.slotItems)
          .toEqual(beforeBelt?.slotItems);
      } finally {
        host.dispose();
      }
      },
    );
  });

  describe("dense-v2 展示检查点传输记录", () => {
    it("同 tick 重读和时间轴定位保留该帧的实际传输", async () => {
      const host = createDenseTransferCheckpointHost("checkpoint-current-tick");

      try {
        await host.actions.start();
        host.actions.pause();
        expect((await host.internalActions.syncToTick(1)).status).toBe("ready");
        const expectedSnapshot = readSimulationSnapshot(host);
        expect(expectedSnapshot?.transfers.length).toBeGreaterThan(0);

        expect((await host.internalActions.syncToTick(1)).status).toBe("ready");
        expect(readSimulationSnapshot(host)).toEqual(expectedSnapshot);

        await host.actions.enableTimeline();
        expect(await host.actions.seekTimelineToTick(0)).toBe(true);
        expect(readSimulationSnapshot(host)).toEqual(expectedSnapshot);
      } finally {
        host.dispose();
      }
    });

    it("未来时间轴检查点与逐 tick 正常推进的目标帧一致", async () => {
      const baselineHost = createDenseTransferCheckpointHost("checkpoint-future-tick");
      const presentationHost = createDenseTransferCheckpointHost("checkpoint-future-tick");

      try {
        await baselineHost.actions.start();
        baselineHost.actions.pause();
        await baselineHost.internalActions.syncToTick(DENSE_FIRST_TRANSFER_STANDARD_TICK);
        const firstTransfers = readSimulationSnapshot(baselineHost)?.transfers;
        await baselineHost.internalActions.syncToTick(DENSE_SECOND_TRANSFER_STANDARD_TICK);
        const expectedSnapshot = readSimulationSnapshot(baselineHost);
        expect(expectedSnapshot?.transfers.length).toBeGreaterThan(0);
        expect(expectedSnapshot?.transfers).not.toEqual(firstTransfers);

        await presentationHost.actions.start();
        presentationHost.actions.pause();
        await presentationHost.internalActions.syncToTick(DENSE_FIRST_TRANSFER_STANDARD_TICK);
        await presentationHost.actions.enableTimeline();
        expect(await presentationHost.actions.seekTimelineToTick(
          DENSE_SECOND_TRANSFER_TIMELINE_TICK,
        )).toBe(true);
        expect(readSimulationSnapshot(presentationHost)).toEqual(expectedSnapshot);
      } finally {
        baselineHost.dispose();
        presentationHost.dispose();
      }
    });

    it("精确命中已保存的历史检查点时恢复当时的传输", async () => {
      const host = createDenseTransferCheckpointHost("checkpoint-retained-tick");

      try {
        await host.actions.start();
        host.actions.pause();
        await host.internalActions.syncToTick(DENSE_SECOND_TRANSFER_STANDARD_TICK);
        const expectedSnapshot = readSimulationSnapshot(host);
        expect(expectedSnapshot?.standardTickRate).toBe(
          FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND,
        );
        expect(expectedSnapshot?.transfers.length).toBeGreaterThan(0);

        await host.internalActions.syncToTick(DENSE_EMPTY_TRANSFER_STANDARD_TICK);
        expect(readSimulationSnapshot(host)?.transfers).toEqual([]);
        await host.actions.enableTimeline();
        expect(await host.actions.seekTimelineToTick(
          DENSE_SECOND_TRANSFER_TIMELINE_TICK,
        )).toBe(true);
        expect(readSimulationSnapshot(host)).toEqual(expectedSnapshot);
      } finally {
        host.dispose();
      }
    });

    it("后续无传输的检查点不沿用上一帧记录", async () => {
      const host = createDenseTransferCheckpointHost("checkpoint-empty-tick");

      try {
        await host.actions.start();
        host.actions.pause();
        await host.internalActions.syncToTick(DENSE_SECOND_TRANSFER_STANDARD_TICK);
        const transferSnapshot = readSimulationSnapshot(host);
        expect(transferSnapshot?.transfers.length).toBeGreaterThan(0);

        await host.actions.enableTimeline();
        expect(await host.actions.seekTimelineToTick(
          DENSE_EMPTY_TRANSFER_TIMELINE_TICK,
        )).toBe(true);
        expect(readSimulationSnapshot(host)?.tickNumber).toBe(DENSE_EMPTY_TRANSFER_STANDARD_TICK);
        expect(readSimulationSnapshot(host)?.transfers).toEqual([]);

        expect((await host.internalActions.syncToTick(DENSE_EMPTY_TRANSFER_STANDARD_TICK)).status)
          .toBe("ready");
        expect(readSimulationSnapshot(host)?.transfers).toEqual([]);
        expect((await host.internalActions.syncToTick(DENSE_EMPTY_TRANSFER_STANDARD_TICK)).status)
          .toBe("ready");
        expect(readSimulationSnapshot(host)?.transfers).toEqual([]);

        expect(await host.actions.seekTimelineToTick(
          DENSE_SECOND_TRANSFER_TIMELINE_TICK,
        )).toBe(true);
        expect(readSimulationSnapshot(host)).toEqual(transferSnapshot);
        expect(await host.actions.seekTimelineToTick(
          DENSE_EMPTY_TRANSFER_TIMELINE_TICK,
        )).toBe(true);
        expect(readSimulationSnapshot(host)?.tickNumber).toBe(DENSE_EMPTY_TRANSFER_STANDARD_TICK);
        expect(readSimulationSnapshot(host)?.transfers).toEqual([]);
      } finally {
        host.dispose();
      }
    });
  });

  it("publishes the Dense 4 TPS timing contract", async () => {
    const currentDocument = createWorldDocument({ baseId: "wuling_protocol_core" });
    const workspace = createDenseTestWorkspace({
      currentDocument,
      readLatestBaseDocuments: async (baseIds) =>
        baseIds.map((baseId) => createWorldDocument({ baseId })),
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      await host.actions.start();
      expect(host.queries.getDocumentRuntimeStatus()).toMatchObject({
        standardTickRate: 4,
        tickRate: 4,
      });
      await host.actions.advancePlaybackByDeltaMs(1_000);
      expect(host.queries.getPerformanceDiagnostics()).toMatchObject({
        tickPerSecond: 4,
        targetTickPerSecond: 4,
        playbackBufferedFrameCount: 1,
        runtimeRetainedStateCount: expect.any(Number),
        timelineRetainedFrameCount: 0,
        timelineGeneratedFramePerSecond: 0,
      });
      expect(readSimulationSnapshot(host)).toMatchObject({
        standardTickRate: 4,
        tickRate: 4,
      });
    } finally {
      host.dispose();
    }
  });

  it("shares one initialization when two callers open the timeline from stop", async () => {
    const currentDocument = createWorldDocument({ baseId: "wuling_protocol_core" });
    const workspace = createDenseTestWorkspace({
      currentDocument,
      readLatestBaseDocuments: async (baseIds) =>
        baseIds.map((baseId) => createWorldDocument({ baseId })),
    });
    const prepareSimulationDocument = vi.fn((document: WorldDocument) => document);
    const host = createSimulationHost(workspace, { workerMode: "runtime", prepareSimulationDocument });

    try {
      expect(host.state.runningState).toBe("stop");
      await Promise.all([host.actions.enableTimeline(), host.actions.enableTimeline()]);
      expect(prepareSimulationDocument).toHaveBeenCalledTimes(1);
      expect(host.state.runningState).toBe("start");
      expect(host.state.timeline).toMatchObject({ enabled: true, readiness: "ready" });
    } finally {
      host.dispose();
    }
  });

  it("starts regional multi-base mode through the dense SimulationHost", async () => {
    const registry = createRegistryContract();
    const currentDocument = createWorldDocument({ baseId: "wuling_protocol_core" });
    const readLatestBaseDocuments = vi.fn(async (baseIds: readonly string[]) =>
      baseIds.map((baseId) => createWorldDocument({ baseId }))
    );
    const workspace = createDenseTestWorkspace({ currentDocument, registry, readLatestBaseDocuments });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      setRegionalMultiBaseSetting(workspace, true);
      await host.actions.start();

      expect(host.state.runningState).toBe("start");
      expect(host.state.simulationMode).toBe(SIMULATION_MODE.regionalMultiBase);
      const readBaseIds = readLatestBaseDocuments.mock.calls[0]?.[0];
      expect(readBaseIds).toHaveLength(6);
      expect(readBaseIds).toContain(currentDocument.baseId);
      expect(readBaseIds).not.toContain("draft_box");
      expect(host.internalState.runtimeStatus).toMatchObject({
        mode: "running",
        error: null,
      });
      await host.actions.advancePlaybackByDeltaMs(500);
      expect(readSimulationSnapshot(host)?.tickNumber).toBeGreaterThanOrEqual(1);
    } finally {
      host.dispose();
    }
  });

  it("keeps the Dense regional simulation running when switching the current base", async () => {
    const registry = createRegistryContract();
    const currentBaseId = "wuling_protocol_core";
    const nextBaseId = registry.baseDefinitions.find(
      (definition) => definition.tag === "武陵" && !definition.isDraft && definition.id !== currentBaseId,
    )!.id;
    const blueprint = loadBlueprintVariantFromFile(
      "src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json",
      "scene-02",
      { engineKind: "factorio-dense" },
    );
    const documentsByBaseId = Object.fromEntries(
      registry.baseDefinitions
        .filter((definition) => definition.tag === "武陵" && !definition.isDraft)
        .map((definition) => {
          const document = definition.id === currentBaseId || definition.id === nextBaseId
            ? createWorldDocumentFromBlueprint(blueprint)
            : createWorldDocument({ baseId: definition.id });
          document.baseId = definition.id;
          document.documentKey = `dense-regional-base-switch-${definition.id}`;
          return [definition.id, document];
        }),
    );
    const documentStore = createSnapshotStore(documentsByBaseId[currentBaseId]!);
    const readLatestBaseDocuments = vi.fn(async (baseIds: readonly string[]) =>
      baseIds.map((baseId) => documentsByBaseId[baseId]!)
    );
    const workspace = createDenseTestWorkspace({
      currentDocument: documentsByBaseId[currentBaseId]!,
      documentStore,
      registry,
      readLatestBaseDocuments,
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      setRegionalMultiBaseSetting(workspace, true);
      await host.actions.start();
      await host.actions.advancePlaybackByDeltaMs(1_000);
      await host.actions.patchRuntimeSlot({
        entityId: "stable-storage",
        storageGroupId: "storage_slot_1",
        slotId: "slot_1",
        itemType: "item_copper_ore",
        count: 13,
        ignoreStock: false,
      });
      const beforeSwitchTickNumber = readSimulationSnapshot(host)!.tickNumber;
      expect(beforeSwitchTickNumber).toBeGreaterThan(0);
      await host.actions.enableTimeline();

      documentStore.setSnapshot(documentsByBaseId[nextBaseId]!);
      await vi.waitFor(() => {
        expect(host.topology.getSnapshot()?.ordering.deviceOrder).toContain(
          `device:warehouse:${nextBaseId}`,
        );
      });

      expect(host.state.runningState).toBe("start");
      expect(host.state.simulationMode).toBe(SIMULATION_MODE.regionalMultiBase);
      expect(readSimulationSnapshot(host)?.tickNumber).toBe(beforeSwitchTickNumber);
      expect(Object.keys(readSimulationSnapshot(host)!.devices)).not.toContainEqual(
        expect.stringContaining("dense-base:"),
      );
      await host.actions.patchRuntimeSlot({
        entityId: "stable-storage",
        storageGroupId: "storage_slot_1",
        slotId: "slot_1",
        itemType: "item_copper_ore",
        count: 11,
        ignoreStock: false,
      });
      expect(host.queries.getDeviceRuntimeStatus("stable-storage")?.slotItems)
        .toContainEqual(expect.objectContaining({
          storageGroupId: "storage_slot_1",
          slotId: "slot_1",
          itemType: "item_copper_ore",
          count: 11,
        }));
      expect(await host.actions.seekTimelineToTick(0)).toBe(true);
      expect(readSimulationSnapshot(host)?.tickNumber).toBe(
        DENSE_TIMELINE_ORIGIN_STANDARD_TICK,
      );

      documentStore.setSnapshot(documentsByBaseId[currentBaseId]!);
      await vi.waitFor(() => {
        expect(host.topology.getSnapshot()?.ordering.deviceOrder).toContain(
          `device:warehouse:${currentBaseId}`,
        );
      });
      expect(readSimulationSnapshot(host)?.tickNumber).toBe(beforeSwitchTickNumber);
      expect(host.queries.getDeviceRuntimeStatus("stable-storage")?.slotItems)
        .toContainEqual(expect.objectContaining({
          storageGroupId: "storage_slot_1",
          slotId: "slot_1",
          itemType: "item_copper_ore",
          count: 13,
        }));

      documentStore.setSnapshot(documentsByBaseId[nextBaseId]!);
      await vi.waitFor(() => {
        expect(host.queries.getDeviceRuntimeStatus("stable-storage")?.slotItems)
          .toContainEqual(expect.objectContaining({
            storageGroupId: "storage_slot_1",
            slotId: "slot_1",
            itemType: "item_copper_ore",
            count: 11,
          }));
      });
      expect(readLatestBaseDocuments).toHaveBeenCalledTimes(1);
    } finally {
      host.dispose();
    }
  });

  it.each(["paused", "advancing"] as const)(
    "同地区快切的同步首帧按基地投影同 ID 的设备和传送带（%s）",
    async (playback) => {
      const registry = createRegistryContract();
      const firstBaseId = "wuling_protocol_core";
      const secondBaseId = "wuling_tianwangping_aid";
      const blueprint = loadBlueprintFromFile(
        "src/tests/fixtures/blueprints/simulation/belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json",
      );
      const firstDocument = createWorldDocumentFromBlueprint(blueprint);
      const secondDocument = {
        ...createWorldDocumentFromBlueprint(blueprint),
        baseId: secondBaseId,
        documentKey: `dense-regional-hot-switch-${secondBaseId}`,
      };
      const documentStore = createSnapshotStore(firstDocument);
      const readLatestBaseDocuments = vi.fn(async (baseIds: readonly string[]) =>
        baseIds.map((baseId) => baseId === secondBaseId
          ? secondDocument
          : createWorldDocument({ baseId })),
      );
      const workspace = createDenseTestWorkspace({
        currentDocument: firstDocument,
        documentStore,
        registry,
        readLatestBaseDocuments,
      });
      setRegionalMultiBaseSetting(workspace, true);
      const host = createSimulationHost(workspace, {
        engineKind: "factorio-dense",
        workerMode: "runtime",
      });

      const expectLocalFrame = (
        baseId: string,
        backgroundBaseId: string,
        tick: number,
        itemType: string,
      ) => {
        expect(readSimulationSnapshot(host)?.tickNumber).toBe(tick);
        expect(host.topology.getSnapshot()?.ordering.deviceOrder).toContain(
          `device:warehouse:${baseId}`,
        );
        expect(host.queries.getDeviceRuntimeStatus("source-storage")?.slotItems).toContainEqual(
          expect.objectContaining({ itemType, count: expect.any(Number) }),
        );
        expect(host.queries.getDeviceRuntimeStatus("belt")?.slotItems).toContainEqual(
          expect.objectContaining({ itemType, count: 1 }),
        );
        expect(host.queries.getDeviceRuntimeStatus(
          `dense-base:${encodeURIComponent(backgroundBaseId)}:source-storage`,
        )).toBeNull();
        expect(host.queries.getWarehouseStats()?.items["item_copper_ore"]?.warehouseCount).toBe(7);
      };

      try {
        await host.actions.start();
        await host.actions.patchRuntimeSlot({
          entityId: `dense-base:${encodeURIComponent(secondBaseId)}:source-storage`,
          storageGroupId: "storage_slot_1",
          slotId: "slot_1",
          itemType: "item_copper_ore",
          count: 11,
          ignoreStock: false,
        });
        await host.actions.patchRuntimeSlot({
          entityId: `warehouse:${firstBaseId}`,
          storageGroupId: "warehouse",
          slotId: "item_copper_ore",
          itemType: "item_copper_ore",
          count: 7,
          ignoreStock: false,
        });
        if (playback === "paused") host.actions.pause();
        const firstBeltTick = 1;
        expect((await host.internalActions.syncToTick(firstBeltTick)).status).toBe("ready");
        expectLocalFrame(firstBaseId, secondBaseId, firstBeltTick, "item_iron_ore");

        const pendingAdvance = playback === "advancing"
          ? host.actions.advancePlaybackByDeltaMs(1000 / FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND)
          : null;
        documentStore.setSnapshot(secondDocument);
        expectLocalFrame(secondBaseId, firstBaseId, firstBeltTick, "item_copper_ore");
        documentStore.setSnapshot(firstDocument);
        expectLocalFrame(firstBaseId, secondBaseId, firstBeltTick, "item_iron_ore");
        documentStore.setSnapshot(secondDocument);
        expectLocalFrame(secondBaseId, firstBaseId, firstBeltTick, "item_copper_ore");

        if (pendingAdvance !== null) {
          await pendingAdvance;
          expectLocalFrame(secondBaseId, firstBaseId, firstBeltTick + 1, "item_copper_ore");
        }
        expect(host.state.runningState).toBe(playback === "paused" ? "pause" : "start");
        expect(host.internalState.runtimeStatus.error).toBeNull();
        expect(readLatestBaseDocuments).toHaveBeenCalledTimes(1);
      } finally {
        host.dispose();
      }
    },
  );

  it("uses one regional Dense graph with a shared warehouse and base-namespaced devices", async () => {
    const registry = createRegistryContract();
    const currentBaseId = "wuling_protocol_core";
    const backgroundBaseId = registry.baseDefinitions.find(
      (definition) => definition.tag === "武陵" && !definition.isDraft && definition.id !== currentBaseId,
    )!.id;
    const blueprint = loadBlueprintFromFile(
      "src/tests/fixtures/blueprints/simulation/regional-long-run/scene-01-region-long-consumer-2d13761d.schema7.json",
    );
    const documentsByBaseId = Object.fromEntries(
      registry.baseDefinitions
        .filter((definition) => definition.tag === "武陵" && !definition.isDraft)
        .map((definition) => {
          const document = definition.id === currentBaseId || definition.id === backgroundBaseId
            ? createWorldDocumentFromBlueprint(blueprint)
            : createWorldDocument({ baseId: definition.id });
          document.baseId = definition.id;
          document.documentKey = `dense-regional-shared-${definition.id}`;
          return [definition.id, document];
        }),
    );
    const currentDocument = documentsByBaseId[currentBaseId]!;
    const workspace = createDenseTestWorkspace({
      currentDocument,
      registry,
      readLatestBaseDocuments: async (baseIds) => baseIds.map(
        (baseId) => documentsByBaseId[baseId]!,
      ),
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      setRegionalMultiBaseSetting(workspace, true);
      await host.actions.start();
      const snapshot = readSimulationSnapshot(host)!;
      expect(Object.keys(snapshot.devices).filter((deviceId) =>
        deviceId.startsWith("device:warehouse:")
      )).toEqual([`device:warehouse:${currentBaseId}`]);
      expect(Object.keys(snapshot.devices)).not.toContain(
        `device:dense-base:${encodeURIComponent(backgroundBaseId)}:unloader`,
      );
      expect(host.topology.getSnapshot()?.ordering.deviceOrder.some((deviceId) =>
        deviceId.includes("dense-base:")
      )).toBe(false);

      await host.actions.patchRuntimeSlot({
        entityId: `dense-base:${encodeURIComponent(backgroundBaseId)}:unloader`,
        storageGroupId: "unloader_buffer",
        slotId: "slot_1",
        itemType: "item_copper_ore",
        count: 7,
        ignoreStock: false,
      });
      expect(host.queries.getDeviceRuntimeStatus("unloader")?.slotItems).toContainEqual(
        expect.objectContaining({
          storageGroupId: "unloader_buffer",
          slotId: "slot_1",
          itemType: "item_copper_ore",
          count: 1,
        }),
      );
      const backgroundSlot = Object.entries(readSimulationSnapshot(host)!.slots).find(
        ([slotId]) => slotId.includes(
          `dense-base:${encodeURIComponent(backgroundBaseId)}:unloader`,
        ),
      )?.[1];
      expect(backgroundSlot).toBeUndefined();
    } finally {
      host.dispose();
    }
  });

  it("aggregates regional power in the single Dense kernel while projecting only the current base", async () => {
    const registry = createRegistryContract();
    const currentBaseId = "wuling_protocol_core";
    const backgroundBaseId = registry.baseDefinitions.find(
      (definition) => definition.tag === "武陵" && !definition.isDraft && definition.id !== currentBaseId,
    )!.id;
    const documentsByBaseId = Object.fromEntries(
      registry.baseDefinitions
        .filter((definition) => definition.tag === "武陵" && !definition.isDraft)
        .map((definition) => {
          const document = definition.id === currentBaseId || definition.id === backgroundBaseId
            ? createWorldDocumentFromBlueprint(loadBlueprintVariantFromFile(
                "src/tests/fixtures/blueprints/simulation/power-system/index.json",
                "scene-01",
                {
                  initialInputCount: 1,
                  name: "powered-grinder",
                  powerX: 4,
                },
              ))
            : createWorldDocument({ baseId: definition.id });
          document.baseId = definition.id;
          document.documentKey = `dense-regional-power-${definition.id}`;
          return [definition.id, document];
        }),
    );
    const workspace = createDenseTestWorkspace({
      currentDocument: documentsByBaseId[currentBaseId]!,
      registry,
      readLatestBaseDocuments: async (baseIds) => baseIds.map(
        (baseId) => documentsByBaseId[baseId]!,
      ),
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      setRegionalMultiBaseSetting(workspace, true);
      await host.actions.start();

      const currentBaseDemand = host.topology.getSnapshot()?.totalPowerDemand ?? 0;
      expect(currentBaseDemand).toBeGreaterThan(0);
      expect(readSimulationSnapshot(host)?.totalPowerDemand).toBeGreaterThan(
        currentBaseDemand,
      );
      expect(host.queries.getDeviceRuntimeStatus(
        `dense-base:${encodeURIComponent(backgroundBaseId)}:grinder`,
      )).toBeNull();
    } finally {
      host.dispose();
    }
  });

  it("fills and seeks the regional timeline from the same Dense checkpoint buffer", async () => {
    const registry = createRegistryContract();
    const currentDocument = createWorldDocument({ baseId: "wuling_protocol_core" });
    const workspace = createDenseTestWorkspace({
      currentDocument,
      registry,
      readLatestBaseDocuments: async (baseIds) =>
        baseIds.map((baseId) => createWorldDocument({ baseId })),
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      setRegionalMultiBaseSetting(workspace, true);
      await host.actions.start();
      await host.actions.enableTimeline();

      expect(host.state.timeline.readiness).toBe("ready");
      expect(host.queries.getPerformanceDiagnostics().timelineRetainedFrameCount)
        .toBeGreaterThan(1);
      expect(await host.actions.seekTimelineToTick(600)).toBe(true);
      expect(readSimulationSnapshot(host)?.tickNumber).toBe(
        DENSE_TIMELINE_ORIGIN_STANDARD_TICK
          + 600 * DENSE_TIMELINE_STEP_STANDARD_TICKS,
      );
    } finally {
      host.dispose();
    }
  });

  it("starts dense regional simulation after excluding unknown entities from a background base", async () => {
    const registry = createRegistryContract();
    const currentDocument = createWorldDocument({ baseId: "wuling_tianwangping_aid" });
    const blueprint = loadBlueprintFromFile("src/tests/fixtures/blueprints/document-scenes/simulation/dense-host-regressions/scene-01-variant-1.schema7.json");
    const staleEntity = blueprint.entities["transmuter_2:1"]!;
    const protocolCoreDocument = createWorldDocument({ baseId: "wuling_protocol_core" });
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/document-scenes/simulation/dense-host-regressions/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // { [staleEntity.id]: staleEntity }
    protocolCoreDocument.entities = blueprint.entities;
    protocolCoreDocument.entityOrder = blueprint.entityOrder;
    // AI-REMOVED 2026-09-14:
    // Reason: 关联链接也属于完整场景，不能在加载后另行拼装。
    // Trigger: 用户要求场景整体文件化；引用相等断言要求变量引用蓝图中的同一实体。
    // Evidence: 原链接与实体引用已原样写入 scene-01 蓝图。
    // Replacement: blueprint.slotLinks。
    // Risk: Low；保留 toBe 身份断言，不改业务预期。
    // Human Review: Required
    // Original code:
    // protocolCoreDocument.slotLinks = [{
    //   id: "stale-warehouse-link",
    //   linkType: "share-all",
    //   source: {
    //     entityId: staleEntity.id,
    //     storageSlotGroupId: "output",
    //     slotId: "slot",
    //   },
    //   target: {
    //     entityId: "warehouse",
    //     storageSlotGroupId: "warehouse",
    //     slotId: "item_copper_ore",
    //   },
    // }];
    protocolCoreDocument.slotLinks = blueprint.slotLinks;
    const workspace = createDenseTestWorkspace({
      currentDocument,
      registry,
      readLatestBaseDocuments: async (baseIds) => baseIds.map((baseId) => {
        if (baseId === protocolCoreDocument.baseId) return protocolCoreDocument;
        if (baseId === currentDocument.baseId) return currentDocument;
        return createWorldDocument({ baseId });
      }),
    });
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      setRegionalMultiBaseSetting(workspace, true);
      await host.actions.start();

      expect(host.state.runningState).toBe("start");
      expect(host.internalState.runtimeStatus).toMatchObject({
        mode: "running",
        error: null,
      });
      expect(protocolCoreDocument.entities[staleEntity.id]).toBe(staleEntity);
      expect(protocolCoreDocument.entityOrder).toEqual([staleEntity.id]);
      expect(protocolCoreDocument.slotLinks).toHaveLength(1);
      expect(consoleWarn).toHaveBeenCalledWith(
        "[industrial-planner:dense-simulation-runtime] Dense simulation ignored unknown document entities.",
        {
          baseId: "wuling_protocol_core",
          ignoredEntityCount: 1,
          ignoredEntities: [{
            entityId: "transmuter_2:1",
            definitionId: "transmuter_2",
            position: { x: 3, y: 4 },
            relatedSlotLinkCount: 1,
          }],
        },
      );
    } finally {
      host.dispose();
      consoleWarn.mockRestore();
    }
  });

  it("starts dense single-base simulation with an unknown entity admission warning", async () => {
    const blueprint = loadBlueprintFromFile("src/tests/fixtures/blueprints/document-scenes/simulation/dense-host-regressions/scene-02-variant-1.schema7.json");
    const staleEntity = blueprint.entities["transmuter_2:1"]!;
    const currentDocument = createWorldDocument({ baseId: "wuling_protocol_core" });
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/document-scenes/simulation/dense-host-regressions/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // { [staleEntity.id]: staleEntity }
    currentDocument.entities = blueprint.entities;
    currentDocument.entityOrder = blueprint.entityOrder;
    const workspace = createDenseTestWorkspace({
      currentDocument,
      readLatestBaseDocuments: async (baseIds) =>
        baseIds.map((baseId) => createWorldDocument({ baseId })),
    });
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      await host.actions.start();

      expect(host.state.runningState).toBe("start");
      expect(host.topology.getSnapshot()?.diagnostics).toContainEqual({
        severity: "warning",
        code: "ignored-unknown-entity-definition",
        message: "Ignored unknown entity \"transmuter_2:1\" with missing definition \"transmuter_2\".",
        entityId: "transmuter_2:1",
        definitionId: "transmuter_2",
      });
      expect(host.queries.getDeviceRuntimeStatus(staleEntity.id)).toBeNull();
      expect(currentDocument.entities[staleEntity.id]).toBe(staleEntity);
    } finally {
      host.dispose();
      consoleWarn.mockRestore();
    }
  });

  it("keeps a missing dense base-builtin definition as a fatal registry error", async () => {
    const registry = createRegistryContract();
    const currentDocument = createWorldDocument({ baseId: "wuling_protocol_core" });
    registry.baseDefinitions = registry.baseDefinitions.map((definition) =>
      definition.id === currentDocument.baseId
        ? {
            ...definition,
            builtinEntities: [{
              id: "broken",
              definitionId: "missing-builtin-definition",
              position: { x: 0, y: 0 },
              rotation: 0,
            }],
          }
        : definition
    );
    const workspace = createDenseTestWorkspace({
      currentDocument,
      registry,
      readLatestBaseDocuments: async (baseIds) =>
        baseIds.map((baseId) => createWorldDocument({ baseId })),
    });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      setRegionalMultiBaseSetting(workspace, true);
      await host.actions.start();

      expect(host.state.runningState).toBe("stop");
      expect(host.internalState.runtimeStatus).toMatchObject({
        mode: "error",
        error: "Missing entity definition \"missing-builtin-definition\".",
      });
    } finally {
      host.dispose();
      consoleError.mockRestore();
    }
  });

  it("isolates the draft box while multi-base mode is enabled", async () => {
    const registry = createRegistryContract();
    const currentDocument = createWorldDocument({ baseId: "draft_box" });
    // AI-REMOVED 2026-12-12:
    // Reason: 草稿隔离回归需要保留同区的正式基地
    // Trigger: 武陵草稿箱与正式基地共享地区，只有正式基地参加多基地仿真
    // Evidence: 本用例直接核对后台读档及会话的运行范围
    // Replacement: 保留完整 Registry，断言没有请求其他基地
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // registry.baseDefinitions = registry.baseDefinitions.filter((definition) =>
    //   definition.id === currentDocument.baseId
    // );
    const readLatestBaseDocuments = vi.fn(async (baseIds: readonly string[]) =>
      baseIds.map((baseId) => createWorldDocument({ baseId }))
    );
    const workspace = createDenseTestWorkspace({ currentDocument, registry, readLatestBaseDocuments });
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      setRegionalMultiBaseSetting(workspace, true);
      await host.actions.start();

      expect(host.state.runningState).toBe("start");
      expect(host.state.simulationMode).toBe(SIMULATION_MODE.singleBase);
      expect(readLatestBaseDocuments).not.toHaveBeenCalled();
      expect(host.queries.getWarehouseStats()).not.toBeNull();
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      host.dispose();
      consoleError.mockRestore();
    }
  });

  it.each([
    { entityId: "gas-diffuser", regional: false },
    { entityId: "power", regional: false },
    { entityId: "gas-diffuser", regional: true },
    { entityId: "power", regional: true },
  ])("运行推进尚未结束时移动 $entityId（regional=$regional）仍完成刷新并继续播放", async ({ entityId, regional }) => {
    const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile(
      "src/tests/fixtures/blueprints/simulation/dense-host-regressions/scene-05-move-during-playback.schema7.json",
    ));
    const documentStore = createSnapshotStore(document);
    const workspace = createDenseTestWorkspace({
      currentDocument: document,
      documentStore,
      readLatestBaseDocuments: async (baseIds) =>
        baseIds.map((baseId) => createWorldDocument({ baseId })),
    });
    setRegionalMultiBaseSetting(workspace, regional);
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      await host.actions.start();
      await host.internalActions.syncToTick(5);
      const rate = host.topology.getSnapshot()!.standardTickRate;
      const originalRange = host.queries.getActiveEnvironmentRanges()[0]!;
      expect(originalRange).toMatchObject({ sourceDeviceId: "device:gas-diffuser" });

      // 不等待前一帧结束，积压下一帧目标，并在途中触发真实文档订阅与拓扑迁移。
      const firstFrame = host.actions.advancePlaybackByDeltaMs(1000);
      const secondFrame = host.actions.advancePlaybackByDeltaMs(1000);
      const entity = document.entities[entityId]!;
      documentStore.setSnapshot({
        ...document,
        entities: {
          ...document.entities,
          [entityId]: { ...entity, position: { x: 0, y: 6 } },
        },
      });
      const nextFrame = host.actions.advancePlaybackByDeltaMs(1000);
      await Promise.all([firstFrame, secondFrame, nextFrame]);

      const expectedTick = 5 + 3 * rate;
      expect(readSimulationSnapshot(host)?.tickNumber).toBe(expectedTick);
      expect(host.state.runningState).toBe("start");
      expect(host.internalState.runtimeStatus.error).toBeNull();
      expect(host.queries.getActiveEnvironmentRanges()).toEqual([{
        ...originalRange,
        gridRect: entityId === "gas-diffuser"
          ? { ...originalRange.gridRect, y: originalRange.gridRect.y + 6 }
          : originalRange.gridRect,
      }]);

      host.actions.pause();
      host.actions.resume();
      await host.actions.advancePlaybackByDeltaMs(500);
      expect(readSimulationSnapshot(host)?.tickNumber).toBe(expectedTick + rate / 2);

      host.actions.stop();
      await host.actions.start();
      await host.actions.advancePlaybackByDeltaMs(1000);
      expect(readSimulationSnapshot(host)?.tickNumber).toBe(rate);
      expect(host.state.runningState).toBe("start");
      expect(host.internalState.runtimeStatus.error).toBeNull();
    } finally {
      host.dispose();
    }
  });

  it("does not rebuild a running dense session for viewport-only document changes", async () => {
    const document = createWorldDocument({ baseId: "wuling_protocol_core" });
    const documentStore = createSnapshotStore(document);
    const workspace = createDenseTestWorkspace({
      currentDocument: document,
      documentStore,
      readLatestBaseDocuments: async (baseIds) =>
        baseIds.map((baseId) => createWorldDocument({ baseId })),
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });

    try {
      await host.actions.start();
      await host.internalActions.syncToTick(5);
      const topologyId = host.internalState.runtimeStatus.topologyId;

      documentStore.setSnapshot({
        ...document,
        documentSettings: {
          ...document.documentSettings,
          viewport: {
            ...document.documentSettings.viewport,
            center: { x: 12, y: -8 },
          },
        },
      });
      await Promise.resolve();
      await Promise.resolve();

      expect(readSimulationSnapshot(host)?.tickNumber).toBe(5);
      expect(host.internalState.runtimeStatus.topologyId).toBe(topologyId);
      expect(host.internalState.runtimeStatus.error).toBeNull();
    } finally {
      host.dispose();
    }
  });
});

function createDenseTransferCheckpointHost(name: string): SimulationHost {
  // 两端普通设备不会直接建立运输边；复用 pipe-transport 的真实管道布局。
  // Dense 的 0.5 秒管道周期对应 1 tick：tick 1 入管，tick 2 出管，tick 3 为空。
  // AI-CORRECTION 2026-09-11: 上述 2 TPS 时序已失效；当前 4 TPS 下半秒周期为 2 tick，传输检查点由文件顶部时间常量推导。
  // AI-REMOVED 2026-09-14:
  // Reason: 场景构造已批量固化为带版本的蓝图文件。
  // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
  // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
  // Replacement: src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json
  // Risk: Low；断言与被测动作不变。
  // Human Review: Required
  // Original code:
  // createBlueprint(name, [
  //     createEntity("source-storage", "liquid_storager_1", 0, 0, 180, {
  //       "storageSlotGroups[0].slots[0].initialItemType": "item_liquid_water",
  //       "storageSlotGroups[0].slots[0].initialCount": 1,
  //     }),
  //     createEntity("pipe", "pipe_straight_1x1", 3, 1),
  //     createEntity("sink-storage", "liquid_storager_1", 4, 0, 180),
  //   ])
  const document = createWorldDocumentFromBlueprint(loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/simulation/dense-host-regressions/index.json", "scene-04", { name }));
  const workspace = createDenseTestWorkspace({
    currentDocument: document,
    readLatestBaseDocuments: async (baseIds) =>
      baseIds.map((baseId) => createWorldDocument({ baseId })),
  });
  return createSimulationHost(workspace, {
    engineKind: "factorio-dense",
    workerMode: "runtime",
  });
}

function createDenseTestWorkspace(options: {
  readonly currentDocument: ReturnType<typeof createWorldDocument>;
  readonly documentStore?: SnapshotStoreReadWrite<ReturnType<typeof createWorldDocument>>;
  readonly registry?: ReturnType<typeof createRegistryContract>;
  readonly readLatestBaseDocuments: (
    baseIds: readonly string[],
  ) => Promise<readonly ReturnType<typeof createWorldDocument>[]>;
}): WorkspaceContract {
  return {
    state: createWorkspaceState(),
    registry: options.registry ?? createRegistryContract(),
    app: null,
    editor: {
      document: options.documentStore ?? createSnapshotStore(options.currentDocument),
      state: {} as never,
      queries: {
        readLatestBaseDocuments: options.readLatestBaseDocuments,
      } as never,
      actions: {} as never,
    },
    render: null,
    simulation: null,
    sync: null,
    audio: null,
    blueprintPlanner: null,
  };
}

// AI-REMOVED 2026-09-20:
// Reason: Dense 区域回归不能再通过公共 SimulationAction 预写内部会话模式。
// Trigger: ST2-RQ-035 要求 start 从 AppContract 的布尔设置固化 SimulationMode。
// Evidence: 本文件七个区域启动场景均在 start 前调用 setRegionalMultiBaseSetting。
// Replacement: setRegionalMultiBaseSetting。
// Risk: Low；每个场景仍在相同启动边界启用多基地。
// Human Review: Required
//
// Original code (seven call sites):
// host.actions.setRegionalMultiBaseEnabled(true);

function setRegionalMultiBaseSetting(
  workspace: WorkspaceContract,
  enabled: boolean,
): void {
  workspace.app = {
    state: { settings: { regionalMultiBaseEnabled: enabled } },
    queries: {},
    actions: {},
  } as unknown as AppContract;
}
