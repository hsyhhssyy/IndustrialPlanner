import { loadBlueprintVariantFromFile, loadBlueprintFromFile } from "./blueprint-test-helpers";
import { describe, expect, it } from "vitest";

import { createRegistryContract } from "@/registry";
// AI-REMOVED 2026-09-14:
// Reason: 场景构造已批量固化为带版本的蓝图文件。
// Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
// Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
// Replacement: src/tests/fixtures/blueprints/simulation/regional-base-runtime/index.json
// Risk: Low；断言与被测动作不变。
// Human Review: Required
// Original code:
// import { createDarkPipeSlotLink } from "@/shared/dark-pipe-link";
import { compileSimulationTopology } from "@/simulation/topology/compiler";
import { buildRegionalWarehouseOutletTable } from "@/simulation/regional/warehouse-outlet-table";
import {
  arbitrateRegionalWarehouseEpoch,
  commitRegionalWarehouseEpoch,
} from "@/simulation/regional/warehouse-arbiter";
import type {
  RegionWarehouseAckBatch,
  RegionWarehouseAuthorityState,
  RegionWarehouseDemandBatch,
} from "@/simulation/regional/types";
import { FactorioDenseSimulationKernel } from "@/simulation/factorio-dense/factorio-dense-simulation-kernel";
import { compileFactorioDenseTopologyLayout } from "@/simulation/factorio-dense/factorio-dense-topology";
import { createWorldDocumentFromBlueprint } from "./blueprint-test-helpers";
// AI-REMOVED 2026-09-14:
// Reason: 场景构造已批量固化为带版本的蓝图文件。
// Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
// Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
// Replacement: src/tests/fixtures/blueprints/simulation/regional-base-runtime/index.json
// Risk: Low；断言与被测动作不变。
// Human Review: Required
// Original code:
// import {
//   createBlueprint,
//   // AI-REMOVED 2026-08-19:
//   // Reason: createDarkPipeSlotLink 由 shared/dark-pipe-link 导出，不属于 blueprint-test-helpers。
//   // Trigger: 新增区域暗管直连回归测试时发现导入来源错误。
//   // Evidence: blueprint-test-helpers.ts 未导出该函数。
//   // Replacement: 文件顶部 @/shared/dark-pipe-link 导入。
//   // Risk: Low
//   // Human Review: Not Required
//   //
//   // Original code:
//   // createDarkPipeSlotLink,
//   createEntity,
//   createWarehouseSlotLink,
// } from "./blueprint-test-helpers";

describe("区域基地 Runtime 门禁", () => {
  it.each(["udpipe_loader_1", "udpipe_loader_2"] as const)(
    "区域模式下未链接的 %s 将流体写入区域仓库 journal",
    (inletDefinitionId) => {
      const registry = createRegistryContract();
      // AI-REMOVED 2026-09-14:
      // Reason: 场景构造已批量固化为带版本的蓝图文件。
      // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
      // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
      // Replacement: src/tests/fixtures/blueprints/simulation/regional-base-runtime/index.json
      // Risk: Low；断言与被测动作不变。
      // Human Review: Required
      // Original code:
      // createBlueprint(
      //         `regional-unlinked-${inletDefinitionId}`,
      //         [
      //           createEntity("source", "udpipe_unloader_1", 0, 0, 180, {
      //             "storageSlotGroups[0].slots[0].initialItemType": "item_liquid_water",
      //             "storageSlotGroups[0].slots[0].initialCount": 1,
      //           }),
      //           createEntity("pipe", "pipe_straight_1x1", 3, 1),
      //           createEntity("inlet", inletDefinitionId, 4, 0, 180),
      //         ],
      //       )
      const document = createWorldDocumentFromBlueprint(loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/simulation/regional-base-runtime/index.json", "scene-01", { inletDefinitionId }));
      const topology = compileSimulationTopology({
        document,
        registry,
        simulationMode: "regional-multi-base",
      standardTickRate: 4,
        poweredEntityIds: new Set(),
        activeActivityIds: [],
      });
      const singleBaseTopology = compileSimulationTopology({
        document,
        registry,
        simulationMode: "single-base",
        poweredEntityIds: new Set(),
        activeActivityIds: [],
      });
      const inletDevice = topology.devices["device:inlet"];
      expect(topology.topologyId).not.toBe(singleBaseTopology.topologyId);
      expect(singleBaseTopology.devices["device:inlet"]?.simulationBehaviors).toEqual([
        expect.objectContaining({
          strategy: "warehouse-sink-when-unlinked",
          storageSlotGroupIds: ["loader_buffer"],
        }),
      ]);
      expect(inletDevice?.simulationBehaviors).toEqual([
        expect.objectContaining({
          strategy: "warehouse-sink-when-unlinked",
          storageSlotGroupIds: ["loader_buffer"],
        }),
      ]);

      const admission = buildRegionalWarehouseOutletTable({
        registry,
        topologies: [{ baseId: document.baseId, regionBaseOrderIndex: 0, topology }],
      });
      expect(admission.ok).toBe(true);
      const runtime = new FactorioDenseSimulationKernel(topology, compileFactorioDenseTopologyLayout(topology, registry), registry, {
        baseId: document.baseId,
        table: admission.table!,
        initialWarehouseCounts: {},
      });

      runtime.prepareRegionalEpoch(0);
      expect(runtime.applyRegionalGrant(0, []).deposits).toEqual([]);
      runtime.finalizeRegionalEpoch(0, {});

      runtime.prepareRegionalEpoch(1);
      expect(runtime.applyRegionalGrant(1, []).deposits).toEqual([{ itemId: "item_liquid_water", amount: 1 }]);
    },
  );

  it("区域模式下已直连的暗管入口保持本地 share-all，不重复写入仓库", () => {
    const registry = createRegistryContract();
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/regional-base-runtime/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint(
    //       "regional-linked-dark-pipe",
    //       [
    //         createEntity("source", "udpipe_unloader_1", 0, 0, 180, {
    //           "storageSlotGroups[0].slots[0].initialItemType": "item_liquid_water",
    //           "storageSlotGroups[0].slots[0].initialCount": 1,
    //         }),
    //         createEntity("pipe", "pipe_straight_1x1", 3, 1),
    //         createEntity("inlet", "udpipe_loader_1", 4, 0, 180),
    //         createEntity("linked-outlet", "udpipe_unloader_1", 10, 0, 180),
    //       ],
    //       [createDarkPipeSlotLink({
    //         inletEntityId: "inlet",
    //         outletEntityId: "linked-outlet",
    //       })],
    //     )
    const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/regional-base-runtime/scene-02-regional-linked-dark-pipe-266c8d9b.schema7.json"));
    const topology = compileSimulationTopology({
      document,
      registry,
      simulationMode: "regional-multi-base",
      standardTickRate: 4,
      poweredEntityIds: new Set(),
      activeActivityIds: [],
    });
    const admission = buildRegionalWarehouseOutletTable({
      registry,
      topologies: [{ baseId: document.baseId, regionBaseOrderIndex: 0, topology }],
    });
    expect(admission.ok).toBe(true);
    const runtime = new FactorioDenseSimulationKernel(topology, compileFactorioDenseTopologyLayout(topology, registry), registry, {
      baseId: document.baseId,
      table: admission.table!,
      initialWarehouseCounts: {},
    });

    runtime.prepareRegionalEpoch(0);
    expect(runtime.applyRegionalGrant(0, []).deposits).toEqual([]);
    runtime.finalizeRegionalEpoch(0, {});

    runtime.prepareRegionalEpoch(1);
    expect(runtime.applyRegionalGrant(1, []).deposits).toEqual([]);
  });

  it("Epoch 0 在 tick1 提货，管道/传送带相位错误时不产生 demand", () => {
    const registry = createRegistryContract();
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/regional-base-runtime/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("regional-runtime-belt", [
    //       createEntity("unloader", "unloader_1", 51, 34, 270),
    //       createEntity("belt_0", "belt_straight_1x1", 52, 35, 0),
    //     ], [
    //       createWarehouseSlotLink("unloader", "item_copper_ore"),
    //     ])
    const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/regional-base-runtime/scene-03-regional-runtime-belt-0af9999d.schema7.json"));
    const topology = compileSimulationTopology({
      document,
      registry,
      simulationMode: "regional-multi-base",
      standardTickRate: 4,
      poweredEntityIds: new Set(),
      activeActivityIds: [],
    });
    const admission = buildRegionalWarehouseOutletTable({
      registry,
      topologies: [{ baseId: document.baseId, regionBaseOrderIndex: 0, topology }],
    });
    expect(admission.ok).toBe(true);
    const table = admission.table!;

    const runtime = new FactorioDenseSimulationKernel(topology, compileFactorioDenseTopologyLayout(topology, registry), registry, {
      baseId: document.baseId,
      table,
      initialWarehouseCounts: { item_copper_ore: 1 },
    });

    const epoch0 = runtime.prepareRegionalEpoch(0);
    expect(epoch0.tickNumber).toBe(1);
    expect(epoch0.demandedOutletIds).toHaveLength(1);

    const state0: RegionWarehouseAuthorityState = {
      warehouseVersion: 0,
      warehouseCounts: { item_copper_ore: 1 },
      cursorByItemId: { item_copper_ore: 0 },
    };
    const demand0: RegionWarehouseDemandBatch = {
      sessionId: "s",
      epochNumber: 0,
      warehouseVersion: 0,
      baseId: document.baseId,
      demandedOutletIds: [...epoch0.demandedOutletIds],
    };
    const arbitration0 = arbitrateRegionalWarehouseEpoch({
      sessionId: "s",
      epochNumber: 0,
      table,
      state: state0,
      demands: [demand0],
    });
    const grant0 = arbitration0.grantsByBaseId[document.baseId]!;
    const applied0 = runtime.applyRegionalGrant(0, [...grant0.grantedOutletIds]);
    expect(applied0.deposits).toEqual([]);
    runtime.finalizeRegionalEpoch(0, arbitration0.provisionalCounts);
    expect(Array.from(applied0.result.transfers.amounts)).toEqual([1]);
    expect(Array.from(applied0.result.transfers.itemIndexes, index => runtime.layout.dictionary.itemIds[index]))
      .toEqual(["item_copper_ore"]);

    const epoch1 = runtime.prepareRegionalEpoch(1);
    expect(epoch1.tickNumber).toBe(3);
    // 第二个 500ms 门禁不属于传送带的整秒相位。
    expect(epoch1.demandedOutletIds).toEqual([]);
    const state1: RegionWarehouseAuthorityState = {
      warehouseVersion: 1,
      warehouseCounts: arbitration0.provisionalCounts,
      cursorByItemId: arbitration0.provisionalCursorByItemId,
    };
    const demand1: RegionWarehouseDemandBatch = {
      sessionId: "s",
      epochNumber: 1,
      warehouseVersion: 1,
      baseId: document.baseId,
      demandedOutletIds: [],
    };
    const arbitration1 = arbitrateRegionalWarehouseEpoch({
      sessionId: "s",
      epochNumber: 1,
      table,
      state: state1,
      demands: [demand1],
    });
    const ack1: RegionWarehouseAckBatch = {
      sessionId: "s",
      epochNumber: 1,
      warehouseVersion: 1,
      baseId: document.baseId,
      grantId: arbitration1.grantsByBaseId[document.baseId]!.grantId,
      appliedOutletIds: [],
      deposits: [],
    };
    const proposal1 = commitRegionalWarehouseEpoch({
      sessionId: "s",
      epochNumber: 1,
      table,
      state: state1,
      expectedBaseIds: [document.baseId],
      arbitration: arbitration1,
      acks: [ack1],
    });
    const applied1 = runtime.applyRegionalGrant(1, []);
    expect(applied1.deposits).toEqual([]);
    runtime.finalizeRegionalEpoch(1, proposal1.warehouseCounts);
    expect(applied1.result.tickNumber).toBe(3);
  });

});
