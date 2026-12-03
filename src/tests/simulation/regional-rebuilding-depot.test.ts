import { describe, expect, it, vi } from "vitest";

import type { AppContract } from "@/domain/app";
import { createWorldDocument } from "@/domain/document/world-document";
import { createRegistryContract } from "@/registry";
import { createSnapshotStore } from "@/shared/snapshot/snapshot-store";
import { createFactorioDenseBlueprintEngine } from "@/simulation/factorio-dense";
import { createSimulationHost, type CreateSimulationHostOptions, type SimulationHost } from "@/simulation/simulation-host";
import { compileSimulationTopology } from "@/simulation/topology";
import { createHeadlessWorkspace } from "./blueprint-runner";
import {
  createWorldDocumentFromBlueprint,
  loadBlueprintFromFile,
  resolveFirstTickNumberAtSimulationMilliseconds,
} from "./blueprint-test-helpers";
import { SIMULATION_ENGINE_MATRIX } from "./simulation-engine-matrix";

const directory = "src/tests/fixtures/blueprints/simulation/regional-rebuilding-depot";
const ming = "item_copper_xiranite_ming";
const hui = "item_copper_xiranite_hui";
const cube = "item_copper_bright_cube";
const rejected = "item_iron_ore";
const items = [ming, hui, cube];

function loadScene(name: string) {
  const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile(`${directory}/${name}.schema7.json`));
  return { ...document, documentSettings: { ...document.documentSettings, powerMode: "real" as const } };
}

function createSession(name: string, options: CreateSimulationHostOptions) {
  const document = loadScene(name);
  const workspace = createHeadlessWorkspace(document, createRegistryContract());
  const documentStore = createSnapshotStore(document);
  workspace.editor = { ...workspace.editor!, document: documentStore };
  const host = createSimulationHost(workspace, { ...options, workerMode: "runtime", engineKind: "factorio-dense" });
  return { host, document, documentStore };
}

async function seek(host: SimulationHost, tickNumber: number) {
  expect((await host.internalActions.syncToTick(tickNumber)).status).toBe("ready");
}

function time(host: SimulationHost, milliseconds: number) {
  return resolveFirstTickNumberAtSimulationMilliseconds(
    host.queries.getDocumentRuntimeStatus()!.standardTickRate,
    milliseconds,
  );
}

function expectDepot(host: SimulationHost, counts: readonly number[]) {
  expect(host.queries.getRegionalRebuildingDepotInventory()).toEqual(
    items.map((itemId, index) => ({ itemId, count: counts[index], capacity: 8_000 })),
  );
}

function beltStock(entityId: string, itemType: string) {
  return { entityId, itemType, storageGroupId: "item_buffer", slotId: "slot_1", count: 1, ignoreStock: false };
}

function expectStats(host: SimulationHost, counts: readonly number[]) {
  const statistics = host.queries.getWarehouseStats();
  expect(statistics?.statsWindowReady).toBe(true);
  expect(items.map(itemId => statistics?.items[itemId]?.consumedPerMinute ?? 0)).toEqual(counts);
  expect(items.map(itemId => statistics?.items[itemId]?.producedPerMinute ?? 0)).toEqual([0, 0, 0]);
}

describe.each(SIMULATION_ENGINE_MATRIX)("武陵重建仓 · 单基地 [%s]", (engineKind) => {
  it("同一条带混送三种物资，按口白名单、总量和速率约束独立生效，旧预装只保留在蓝图", async () => {
    const { host, document } = createSession("mixed", {
      engineKind,
      getRegionalResourceSettings: () => [{ itemId: rejected, mode: "infinite", perMinute: 10 }],
    });
    const oldConfig = { ...document.entities["mixed-port"]!.config };
    try {
      expect(host.queries.getRegionalRebuildingDepotInventory()).toBeNull();
      await host.actions.start();
      host.actions.pause();
      await seek(host, 0);
      expectDepot(host, [0, 0, 0]);
      expect(host.queries.getWarehouseStats()?.items[rejected]).toMatchObject({ infinite: true, warehouseCount: 0 });

      const mixedItems: string[] = [];
      const boundary = time(host, 10_000);
      for (let tick = 1; tick <= time(host, 20_000); tick += 1) {
        await seek(host, tick);
        if (tick === boundary - 1) {
          expect(host.queries.getDeviceRuntimeStatus("restricted-port")?.admissionCounters?.["item_input:in_n_0"])
            .toMatchObject({ itemType: hui, limit: 3, perMinuteLimit: 12, count: 2, rateWindowCount: 2 });
        }
        for (const transfer of host.queries.getCurrentTickItemTransfers()) {
          if (transfer.sourceDeviceId === "mixed-belt" && transfer.targetDeviceId === "mixed-port") {
            mixedItems.push(transfer.itemId);
          }
        }
      }
      expect(new Set(mixedItems)).toEqual(new Set(items));
      expect(mixedItems).toHaveLength(6);
      expectDepot(host, [4, 5, 2]);
      expect(host.queries.getDeviceRuntimeStatus("restricted-port")?.admissionCounters?.["item_input:in_n_0"])
        .toMatchObject({ count: 3, rateWindowCount: 0 });
      expect(host.queries.getDeviceRuntimeStatus("wrong-belt")?.slotItems)
        .toContainEqual(expect.objectContaining({ itemType: rejected, count: 1 }));
      expect(host.queries.getDeviceRuntimeStatus("filtered-belt")?.slotItems)
        .toContainEqual(expect.objectContaining({ itemType: ming, count: 1 }));
      expect(host.queries.getDeviceRuntimeStatus("allowed-belt")?.slotItems)
        .toContainEqual(expect.objectContaining({ itemType: hui, count: 1 }));
      expect(document.entities["mixed-port"]?.config).toEqual(oldConfig);

      await seek(host, time(host, 60_000));
      expectStats(host, [0, 0, 0]);
      host.actions.stop();
      await host.actions.start();
      host.actions.pause();
      await seek(host, 0);
      expectDepot(host, [0, 0, 0]);
      expect(document.entities["mixed-port"]?.config).toEqual(oldConfig);
    } finally {
      host.dispose();
    }
  });

  it.each([10_000, 20_000])("同刻只扣齐料批次，按周期恰计一次消耗（补货于 %s ms）", async (deliveryTime) => {
    const { host, document } = createSession("cycle", { engineKind });
    try {
      await host.actions.start();
      host.actions.pause();
      await seek(host, 0);
      expectDepot(host, [0, 0, 0]);
      await host.actions.patchRuntimeSlot({
        entityId: `device:warehouse:${document.baseId}`, storageGroupId: "warehouse", slotId: cube,
        itemType: cube, count: 60, ignoreStock: false,
      });
      const first = time(host, 10_000);
      await seek(host, first - 1);
      expectDepot(host, [5, 5, 9]);
      expect(host.queries.getWarehouseStats()?.items[cube]?.warehouseCount).toBe(60);

      if (deliveryTime === 20_000) {
        await seek(host, first);
        expectDepot(host, [5, 5, 9]);
      }

      const boundary = time(host, deliveryTime);
      await seek(host, boundary - 1);
      await host.actions.patchRuntimeSlot(beltStock("extra-cube-belt", cube));
      expectDepot(host, [5, 5, 9]);
      await seek(host, boundary);

      const transfers = host.queries.getCurrentTickItemTransfers();
      expect(transfers).toContainEqual({
        sourceDeviceId: "extra-cube-belt", targetDeviceId: "extra-port", itemId: cube, amount: 1,
      });
      expect(transfers.some(({ sourceDeviceId }) => sourceDeviceId === "port" || sourceDeviceId === "extra-port"))
        .toBe(false);
      expectDepot(host, [0, 0, 0]);
      expect(host.queries.getWarehouseStats()?.items[cube]?.warehouseCount).toBe(60);

      await seek(host, time(host, 60_000));
      expectStats(host, [5, 5, 10]);
      expect(host.queries.getWarehouseStats()?.items[cube]?.warehouseCount).toBe(60);
    } finally {
      host.dispose();
    }
  });
});

describe("武陵重建仓 · Dense 会话", () => {
  it("真实上游送达 7,999 后，两个入口争夺最后一个位置，另一种物料仍可入仓", () => {
    const registry = createRegistryContract();
    const topology = compileSimulationTopology({
      document: loadScene("capacity"), registry, simulationMode: "single-base",
      standardTickRate: 4, poweredEntityIds: new Set(),
    });
    const [mingSlot, huiSlot] = topology.regionalRebuildingDepot!.inputs;
    const engine = createFactorioDenseBlueprintEngine(registry, { topology, powerMode: "real", initialSlots: [{
      entityId: "first-ming-source", storageGroupId: "infinite_output_buffer", slotId: "infinite_output_slot_1",
      itemType: ming, count: 50, ignoreStock: true,
    }] });
    const readCount = (slotId: string) => engine.readSlots().find(slot => slot.slotId === slotId)?.count;
    try {
      let deposited = 0;
      // 在完整物流上累计 7,999，历史状态不需要直接写入重建仓。
      for (let tick = 0; deposited < 7_999 && tick < 65_000; tick += 1) {
        engine.advance();
        engine.visitTransfers(({ itemType, amount, edgeId }) => {
          const edge = topology.transferEdges[edgeId]!;
          if (itemType === ming && topology.ports[edge.targetPortId]?.deviceId === "device:port") deposited += amount;
        });
      }
      expect(deposited).toBe(7_999);
      expect(readCount(mingSlot!.slotId)).toBe(7_999);
      engine.patchRuntimeSlot({
        entityId: "first-ming-source", storageGroupId: "infinite_output_buffer", slotId: "infinite_output_slot_1",
        itemType: ming, count: 0, ignoreStock: false,
      });
      engine.patchRuntimeSlot(beltStock("first-ming-belt", ming));
      engine.patchRuntimeSlot(beltStock("second-ming-belt", ming));
      engine.patchRuntimeSlot(beltStock("hui-belt", hui));
      let acceptedMing = 0;
      for (let tick = 0; tick < 8; tick += 1) {
        engine.advance();
        engine.visitTransfers(({ itemType, amount }) => {
          if (itemType === ming) acceptedMing += amount;
        });
      }
      expect(acceptedMing).toBe(1);
      expect(readCount(mingSlot!.slotId)).toBe(8_000);
      expect(readCount(huiSlot!.slotId)).toBe(1);
      const rejectedMing = engine.readSlots().filter(({ slotId, itemType, count }) =>
        /device:(first|second)-ming-belt\//.test(slotId) && itemType === ming && count > 0);
      expect(rejectedMing.reduce((sum, slot) => sum + slot.count, 0)).toBe(1);
    } finally {
      engine.dispose();
    }
  });

  it.each([
    { engineKind: "factorio-dense", initialFactorioDenseTickRate: 2 },
    { engineKind: "factorio-dense", initialFactorioDenseTickRate: 4 },
  ] as const)("在 $engineKind / $initialFactorioDenseTickRate TPS 暂停热重编，零端口连续两轮扣料，回放不重复结算", async (options) => {
    const { host, document, documentStore } = createSession("lifecycle", options);
    try {
      await host.actions.start();
      host.actions.pause();
      const switchesTickRate = "initialFactorioDenseTickRate" in options && options.initialFactorioDenseTickRate === 2;
      const pauseTick = switchesTickRate ? time(host, 9_000) : time(host, 10_000) - 1;
      await seek(host, pauseTick);
      expectDepot(host, [10, 10, 20]);
      await host.actions.advancePlaybackByDeltaMs(2_000);
      expect(host.queries.getDocumentRuntimeStatus()?.tickNumber).toBe(pauseTick);
      expectDepot(host, [10, 10, 20]);

      const entities = Object.fromEntries(Object.entries(document.entities)
        .filter(([, entity]) => entity.definitionId !== "wonder_supply_port_1"));
      documentStore.setSnapshot({ ...document, entities, entityOrder: Object.keys(entities) });
      expect((await host.internalActions.refreshFromCurrentDocument()).status).toBe("started");
      expectDepot(host, [10, 10, 20]);
      expect(host.queries.getDocumentRuntimeStatus()?.tickNumber).toBe(pauseTick);
      expect(host.queries.getDeviceRuntimeStatus("port-0")).toBeNull();
      expect(host.queries.getDeviceRuntimeStatus("port-3")).toBeNull();

      if (switchesTickRate) {
        expect(host.queries.getDocumentRuntimeStatus()?.standardTickRate).toBe(2);
        host.actions.setSimulationSpeed(1);
        await vi.waitFor(() => expect(host.queries.getDocumentRuntimeStatus()).toMatchObject({
          standardTickRate: 4,
          tickNumber: resolveFirstTickNumberAtSimulationMilliseconds(4, 9_000),
        }));
        expectDepot(host, [10, 10, 20]);
      }
      const firstBoundary = time(host, 10_000);
      await seek(host, firstBoundary);
      expectDepot(host, [5, 5, 10]);
      await seek(host, time(host, 20_000) - 1);
      expectDepot(host, [5, 5, 10]);
      const secondBoundary = time(host, 20_000);
      await seek(host, secondBoundary);
      expectDepot(host, [0, 0, 0]);
      if (options.engineKind === "factorio-dense") {
        await seek(host, secondBoundary + 1);
        await host.actions.enableTimeline();
        const tickDuration = host.state.timeline.tickDurationSeconds;
        expect(await host.actions.seekTimelineToTick(10 / tickDuration)).toBe(true);
        expect(host.queries.getDocumentRuntimeStatus()?.tickNumber).toBe(firstBoundary);
        expectDepot(host, [5, 5, 10]);
        expect(await host.actions.seekTimelineToTick(20 / tickDuration)).toBe(true);
        expect(host.queries.getDocumentRuntimeStatus()?.tickNumber).toBe(secondBoundary);
        expectDepot(host, [0, 0, 0]);
        await seek(host, time(host, 60_000));
        expectStats(host, [10, 10, 20]);
        host.actions.disableTimeline();
      }
      documentStore.setSnapshot(document);
      expect((await host.internalActions.refreshFromCurrentDocument()).status).toBe("started");
      expectDepot(host, [0, 0, 0]);
      expect(host.queries.getDeviceRuntimeStatus("port-0")).not.toBeNull();
    } finally {
      host.dispose();
    }
  });

  it("两基地合图共享所有物资，每周期只扣一批，切换视角不结算", async () => {
    const registry = createRegistryContract();
    const first = loadScene("regional-a");
    const second = loadScene("regional-b");
    const workspace = createHeadlessWorkspace(first, registry);
    const documentStore = createSnapshotStore(first);
    workspace.editor = { ...workspace.editor!, document: documentStore, queries: {
      ...workspace.editor!.queries,
      readLatestBaseDocuments: async (baseIds) => baseIds.map(baseId =>
        baseId === first.baseId ? first : baseId === second.baseId ? second : createWorldDocument({ baseId })),
    } };
    workspace.app = { state: { settings: { regionalMultiBaseEnabled: true } } } as AppContract;
    const host = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime" });

    try {
      await host.actions.start();
      host.actions.pause();
      expect(host.state.simulationMode).toBe("regional-multi-base");
      const boundary = time(host, 10_000);
      await seek(host, boundary - 1);
      expectDepot(host, [10, 10, 20]);
      documentStore.setSnapshot(second);
      await vi.waitFor(() => expect(host.topology.getSnapshot()?.ordering.deviceOrder).toContain(`device:warehouse:${second.baseId}`));
      expectDepot(host, [10, 10, 20]);
      expect(host.queries.getDocumentRuntimeStatus()?.tickNumber).toBe(boundary - 1);

      await seek(host, boundary);
      expectDepot(host, [5, 5, 10]);
      documentStore.setSnapshot(first);
      await vi.waitFor(() => expect(host.topology.getSnapshot()?.ordering.deviceOrder).toContain(`device:warehouse:${first.baseId}`));
      expectDepot(host, [5, 5, 10]);
      expect(host.queries.getDocumentRuntimeStatus()?.tickNumber).toBe(boundary);
      await seek(host, time(host, 20_000));
      expectDepot(host, [0, 0, 0]);
      await seek(host, time(host, 60_000));
      expectStats(host, [10, 10, 20]);
    } finally {
      host.dispose();
    }
  });
});
