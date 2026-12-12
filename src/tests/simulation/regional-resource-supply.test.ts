import { loadBlueprintFromFile } from "./blueprint-test-helpers";
import { describe, expect, it, vi } from "vitest";

import type { AppContract } from "@/domain/app/app-contract";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorldDocument } from "@/domain/document/world-document";
import { createRegistryContract } from "@/registry";
import { createSnapshotStore } from "@/shared/snapshot/snapshot-store";
import { buildRegionalWarehouseOutletTable } from "@/simulation/regional/warehouse-outlet-table";
import { createSimulationHost, type SimulationEngineKind } from "@/simulation/simulation-host";
import { compileSimulationTopology } from "@/simulation/topology/compiler";
import type {
  CompiledSimulationTopology,
  RegionalResourceSupplySetting,
} from "@/simulation/contracts/types";
import { createHeadlessWorkspace, runBlueprintSimulation } from "./blueprint-runner";
// AI-REMOVED 2026-09-14:
// Reason: 场景构造已批量固化为带版本的蓝图文件。
// Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
// Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
// Replacement: src/tests/fixtures/blueprints/simulation/regional-resource-supply/index.json
// Risk: Low；断言与被测动作不变。
// Human Review: Required
// Original code:
// import {
//   createBlueprint,
//   createEntity,
//   createWarehouseSlotLink,
//   createWorldDocumentFromBlueprint,
//   getFirstTickAtSimulationMilliseconds,
//   getTick,
// } from "./blueprint-test-helpers";
import { createWorldDocumentFromBlueprint, getFirstTickAtSimulationMilliseconds, getTick } from "./blueprint-test-helpers";
import { runRegionalBlueprintSimulation } from "./regional-blueprint-runner";
import { SIMULATION_ENGINE_MATRIX } from "./simulation-engine-matrix";

const FINITE_SOURCE_ORE: readonly RegionalResourceSupplySetting[] = [{
  itemId: "item_originium_ore",
  mode: "rate",
  perMinute: 540,
}];

describe("地区资源供给", () => {
  describe.each(SIMULATION_ENGINE_MATRIX)("单基地运行行为 [%s]", (engineKind) => {
    it("每 10000ms 提交有限资源，并为固定及可配置无限资源投影独立状态", async () => {
      // AI-REMOVED 2026-09-14:
      // Reason: 场景构造已批量固化为带版本的蓝图文件。
      // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
      // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
      // Replacement: src/tests/fixtures/blueprints/simulation/regional-resource-supply/index.json
      // Risk: Low；断言与被测动作不变。
      // Human Review: Required
      // Original code:
      // createBlueprint("regional-resource-single", [])
      const report = await runBlueprintSimulation({
        blueprint: loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/regional-resource-supply/scene-01-regional-resource-single-7396c6c1.schema7.json"),
        maxDurationSeconds: 10.5,
        registry: createRegistryContract(),
        engineKind,
        regionalResources: [
          ...FINITE_SOURCE_ORE,
          { itemId: "item_iron_ore", mode: "infinite", perMinute: 10 },
        ],
      });
      const beforeBoundary = getFirstTickAtSimulationMilliseconds(report, 9_500);
      const boundary = getFirstTickAtSimulationMilliseconds(report, 10_000);

      const initialStats = getTick(report, 0).warehouseStats;
      expect(initialStats?.items["item_iron_ore"]).toMatchObject({
        infinite: true,
        warehouseCount: 0,
        producedPerMinute: 0,
      });
      expect(initialStats?.items["item_liquid_water"]?.infinite).toBe(true);
      expect(initialStats?.items["item_liquid_acid"]?.infinite).toBe(true);
      expect(beforeBoundary.warehouseStats?.items["item_originium_ore"]).toBeUndefined();
      expect(boundary.warehouseStats?.items["item_originium_ore"]).toMatchObject({
        infinite: false,
        warehouseCount: 90,
      });

      // AI-REMOVED 2026-09-08:
      // Reason: 单基地资源提交边界绑定 Legacy tick 200/201。
      // Trigger: 地区资源供给接入求解器矩阵并统一使用毫秒语义。
      // Evidence: 两种引擎共同契约是 9500ms 尚未提交、10000ms 第一 tick 完成提交。
      // Replacement: beforeBoundary 与 boundary。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // maxTickNumber: 201,
      // expect(getTick(report, 200).warehouseStats?.items["item_originium_ore"]).toBeUndefined();
      // expect(getTick(report, 201).warehouseStats?.items["item_originium_ore"]).toMatchObject({
      //   infinite: false,
      //   warehouseCount: 90,
      // });
    });
  });

  it("有限地区 Profile 覆盖设备文档中的旧自然资源 ignoreStock", () => {
    const registry = createRegistryContract();
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/regional-resource-supply/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint(
    //       "regional-resource-policy-precedence",
    //       [
    //         createEntity("unloader", "unloader_1", 51, 34, 270, {
    //           "storageSlotGroups[0].slots[0].ignoreStock": true,
    //         }),
    //         createEntity("belt", "belt_straight_1x1", 52, 35),
    //       ],
    //       [createWarehouseSlotLink("unloader", "item_originium_ore")],
    //     )
    const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/regional-resource-supply/scene-02-regional-resource-policy-precedence-234650c4.schema7.json"));
    const topology = compileSimulationTopology({
      document,
      registry,
      simulationMode: "regional-multi-base",
      poweredEntityIds: new Set(),
      activeActivityIds: [],
      regionalResources: FINITE_SOURCE_ORE,
    });
    const admission = buildRegionalWarehouseOutletTable({
      registry,
      topologies: [{ baseId: document.baseId, regionBaseOrderIndex: 0, topology }],
    });

    expect(admission.ok).toBe(true);
    expect(Object.values(admission.table!.outletById)).toEqual([
      expect.objectContaining({ itemId: "item_originium_ore", ignoreStock: false }),
    ]);
  });

  describe.each(SIMULATION_ENGINE_MATRIX)("多基地运行行为 [%s]", (engineKind) => {
    it("有限资源在 10 秒边界入仓，首个完整分钟产率为 60", async () => {
      const report = await runRegionalBlueprintSimulation({
        registry: createRegistryContract(),
        engineKind,
        scenario: {
          name: "regional-resource-supply",
          regionTag: "武陵",
          currentBaseId: "wuling_protocol_core",
          untilSeconds: 60,
          timeoutMs: 30_000,
          captureMilliseconds: [9_500, 10_000],
          regionalResources: [{
            itemId: "item_originium_ore",
            mode: "rate",
            perMinute: 60,
          }],
        },
      });
      const beforeBoundary = report.captures[0]!;
      const boundary = report.captures[1]!;
      const fullMinute = report.captures[2]!;

      expect(report.captures).toHaveLength(3);
      expect(report.baseIds.length).toBeGreaterThan(1);
      expect(beforeBoundary.warehouseCounts["item_originium_ore"]).toBeUndefined();
      expect(boundary.warehouseCounts["item_originium_ore"]).toBe(10);
      expect(boundary.warehouseStats?.statsWindowReady).toBe(false);
      expect(boundary.warehouseStats?.items["item_originium_ore"]).toMatchObject({
        warehouseCount: 10,
        infinite: false,
      });
      expect(boundary.warehouseStats?.items["item_liquid_water"]?.infinite).toBe(true);
      expect(fullMinute.warehouseStats?.statsWindowReady).toBe(true);
      expect(fullMinute.warehouseStats?.items["item_originium_ore"]).toMatchObject({
        producedPerMinute: 60,
        warehouseCount: 60,
        infinite: false,
      });
    });

    it.each([
      {
        label: "未传 getRegionalResourceSettings 时保留蓝图自然资源 ignoreStock: true 并支持基地切换",
        getRegionalResourceSettings: undefined,
        expectedIgnoreStock: true,
        expectedBeltCount: 1,
      },
      {
        label: "显式传入空地区资源表 [] 时仍将自然资源 ignoreStock 覆写为 false",
        getRegionalResourceSettings: () => [] as readonly RegionalResourceSupplySetting[],
        expectedIgnoreStock: false,
        expectedBeltCount: 0,
      },
    ])("$label", async ({ getRegionalResourceSettings, expectedIgnoreStock, expectedBeltCount }) => {
      const { host, currentBaseId, nextBaseId, switchBase } = createRegionalPolicyFixture({
        engineKind,
        ...(getRegionalResourceSettings === undefined
          ? {}
          : { getRegionalResourceSettings }),
      });
      try {
        await host.actions.start();
        host.actions.pause();

        expect(readUnloaderCompiledIgnoreStock(host.topology.getSnapshot())).toBe(expectedIgnoreStock);
        expect(host.queries.getDeviceRuntimeStatus("unloader")?.slotItems).toContainEqual(
          expect.objectContaining({
            storageGroupId: "unloader_buffer",
            slotId: "slot_1",
            ignoreStock: expectedIgnoreStock,
          }),
        );
        expect(host.queries.getWarehouseStats()?.items["item_liquid_water"]?.infinite).toBe(true);

        expect((await host.internalActions.syncToTick(1)).status).toBe("ready");
        if (expectedBeltCount > 0) {
          expect(host.queries.getDeviceRuntimeStatus("belt")?.slotItems).toContainEqual(
            expect.objectContaining({
              itemType: "item_originium_ore",
              count: expectedBeltCount,
            }),
          );
        } else {
          expect(
            host.queries.getDeviceRuntimeStatus("belt")?.slotItems.every(
              (slot) => slot.itemType === null && slot.count === 0,
            ),
          ).toBe(true);
        }

        switchBase(nextBaseId);
        await vi.waitFor(() => {
          expect(host.topology.getSnapshot()?.ordering.deviceOrder).toContain(
            `device:warehouse:${nextBaseId}`,
          );
        });

        switchBase(currentBaseId);
        await vi.waitFor(() => {
          expect(host.topology.getSnapshot()?.ordering.deviceOrder).toContain(
            `device:warehouse:${currentBaseId}`,
          );
        });

        expect(readUnloaderCompiledIgnoreStock(host.topology.getSnapshot())).toBe(expectedIgnoreStock);
        expect(host.queries.getDeviceRuntimeStatus("unloader")?.slotItems).toContainEqual(
          expect.objectContaining({
            storageGroupId: "unloader_buffer",
            slotId: "slot_1",
            ignoreStock: expectedIgnoreStock,
          }),
        );
      } finally {
        host.dispose();
      }
    });
  });

});

function createRegionalPolicyFixture(options: {
  readonly engineKind: SimulationEngineKind;
  readonly getRegionalResourceSettings?: (regionTag: string) => readonly RegionalResourceSupplySetting[];
}) {
  const registry = createRegistryContract();
  const currentBaseId = "wuling_protocol_core";
  const nextBaseId = registry.baseDefinitions.find(
    (definition) => definition.tag === "武陵" && !definition.isDraft && definition.id !== currentBaseId,
  )!.id;
  const blueprint = loadBlueprintFromFile(
    "src/tests/fixtures/blueprints/simulation/regional-resource-supply/scene-02-regional-resource-policy-precedence-234650c4.schema7.json",
  );
  const documentsByBaseId = Object.fromEntries(
    registry.baseDefinitions
      .filter((definition) => definition.tag === "武陵" && !definition.isDraft)
      .map((definition) => {
        const document = definition.id === currentBaseId
          ? createWorldDocumentFromBlueprint(blueprint)
          : createWorldDocument({ baseId: definition.id });
        document.baseId = definition.id;
        document.documentKey = `regional-resource-policy-${definition.id}`;
        return [definition.id, document];
      }),
  );
  const documentStore = createSnapshotStore(documentsByBaseId[currentBaseId]!);
  const baseWorkspace = createHeadlessWorkspace(documentsByBaseId[currentBaseId]!, registry);
  const workspace: WorkspaceContract = {
    ...baseWorkspace,
    app: {
      state: { settings: { regionalMultiBaseEnabled: true } },
      queries: {},
      actions: {},
    } as unknown as AppContract,
    editor: {
      ...baseWorkspace.editor!,
      document: documentStore,
      queries: {
        readLatestBaseDocuments: async (baseIds: readonly string[]) =>
          baseIds.map((baseId) => documentsByBaseId[baseId]!),
      } as unknown as NonNullable<WorkspaceContract["editor"]>["queries"],
    },
  };
  const host = createSimulationHost(workspace, {
    engineKind: options.engineKind,
    workerMode: "runtime",
    ...(options.getRegionalResourceSettings === undefined
      ? {}
      : { getRegionalResourceSettings: options.getRegionalResourceSettings }),
  });
  return {
    host,
    currentBaseId,
    nextBaseId,
    switchBase: (baseId: string) => {
      documentStore.setSnapshot(documentsByBaseId[baseId]!);
    },
  };
}

function readUnloaderCompiledIgnoreStock(
  topology: CompiledSimulationTopology | null,
): boolean | undefined {
  const unloader = topology?.devices["device:unloader"];
  if (unloader === undefined) return undefined;
  for (const nodeId of unloader.nodeIds) {
    for (const slotId of topology?.nodes[nodeId]?.slotIds ?? []) {
      const slot = topology?.slots[slotId];
      if (slot?.sourceStorageSlotGroupId === "unloader_buffer") {
        return slot.ignoreStock;
      }
    }
  }
  return undefined;
}
