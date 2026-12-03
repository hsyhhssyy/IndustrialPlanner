import { loadBlueprintFromFile } from "./blueprint-test-helpers";
import {
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { createRegistryContract } from "@/registry";
import { FactorioDenseProjectionStore } from "@/simulation/factorio-dense";
import { createSimulationHost } from "@/simulation/simulation-host";
import { readSimulationSnapshot } from "@/simulation/testkit";
import { createSnapshotStore } from "@/shared/snapshot/snapshot-store";

import { createHeadlessWorkspace } from "./blueprint-runner";
// AI-REMOVED 2026-09-14:
// Reason: 场景构造已批量固化为带版本的蓝图文件。
// Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
// Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
// Replacement: src/tests/fixtures/blueprints/simulation/engine-boundary/index.json
// Risk: Low；断言与被测动作不变。
// Human Review: Required
// Original code:
// import {
//   createBlueprint,
//   createEntity,
//   createWorldDocumentFromBlueprint,
//   resolveFirstTickNumberAtSimulationMilliseconds,
// } from "./blueprint-test-helpers";
import { createEntity, createWorldDocumentFromBlueprint, resolveFirstTickNumberAtSimulationMilliseconds } from "./blueprint-test-helpers";
import { describeSimulationEngineMatrix } from "./simulation-engine-matrix";

describeSimulationEngineMatrix("simulation engine boundary", (engineKind) => {
  it("keeps public state free of snapshots while queries follow runtime edits and restart", async () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/engine-boundary/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("engine-boundary-storage", [
    //       createEntity("storage", "storager_1", 0, 0, 0, {
    //         "storageSlotGroups[0].slots[0].initialItemType": "item_copper_ore",
    //         "storageSlotGroups[0].slots[0].initialCount": 7,
    //       }),
    //       createEntity("power", "power_diffuser_1", 4, 0),
    //     ])
    const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/engine-boundary/scene-01-engine-boundary-storage-9bf3f855.schema7.json"));
    const workspace = createHeadlessWorkspace(document, createRegistryContract());
    const host = createSimulationHost(workspace, { engineKind, workerMode: "runtime" });
    try {
      expect(host.queries.getDeviceOperatingStatus("storage")).toBe("closed");
      expect(host.queries.getDeviceRuntimeStatus("storage")).toBeNull();
      expect(readSimulationSnapshot(host)).toBeNull();
      await host.actions.start();
      expect(host.queries.getDeviceOperatingStatus("storage")).toBe("idle");
      expect(host.queries.getDeviceOperatingStatus("device:storage")).toBe("idle");
      expect(host.queries.getDeviceOperatingStatus("power")).toBe("normal");
      expect(host.queries.getDeviceOperatingStatus("device:power")).toBe("normal");
      expect(host.state).not.toHaveProperty("statistics");
      expect(host.state).not.toHaveProperty("bufferSize");
      expect(host.queries.getPerformanceDiagnostics()).toMatchObject({
        targetTickPerSecond: host.queries.getDocumentRuntimeStatus()?.tickRate,
      });
      expect(host.state).not.toHaveProperty("currentSnapshot");
      expect(host.internalState).not.toHaveProperty("currentSnapshot");
      expect(host.queries.getDeviceRuntimeStatus("storage")?.slotItems).toContainEqual(
        expect.objectContaining({ itemType: "item_copper_ore", count: 7 }),
      );
      expect(host.queries.getDeviceRuntimeStatus("device:storage")).toEqual(
        host.queries.getDeviceRuntimeStatus("storage"),
      );
      const before = readSimulationSnapshot(host);
      const beforeJson = JSON.stringify(before);
      const beforeRuntimeStatus = host.queries.getDeviceRuntimeStatus("storage");
      const beforeRuntimeStatusJson = JSON.stringify(beforeRuntimeStatus);
      host.actions.pause();
      await host.actions.patchRuntimeSlot({
        entityId: "storage", storageGroupId: "storage_slot_1", slotId: "slot_1",
        itemType: "item_copper_ore", count: 11, ignoreStock: false,
      });
      expect(host.queries.getDeviceRuntimeStatus("storage")?.slotItems).toContainEqual(
        expect.objectContaining({ itemType: "item_copper_ore", count: 11 }),
      );
      expect(JSON.stringify(before)).toBe(beforeJson);
      expect(JSON.stringify(beforeRuntimeStatus)).toBe(beforeRuntimeStatusJson);
      expect(host.queries.getDeviceRuntimeStatus("storage")).not.toBe(beforeRuntimeStatus);
      expect(host.queries.getDeviceRuntimeStatus("missing")).toBeNull();
      expect(host.queries.getDeviceOperatingStatus("missing")).toBeNull();
      expect(host.queries.getPipeFluidItemId("missing")).toBeNull();
      expect(host.queries.isPipeDeviceSlotOccupied("missing")).toBe(false);
      expect(host.queries.getDeviceActiveGasItemIds("missing")).toBeNull();
      host.actions.stop();
      expect(host.queries.getDeviceOperatingStatus("storage")).toBe("closed");
      expect(host.queries.getDeviceOperatingStatus("power")).toBe("closed");
      expect(host.queries.getDeviceRuntimeStatus("storage")).toBeNull();
      expect(readSimulationSnapshot(host)).toBeNull();
      await host.actions.start();
      expect(host.queries.getDeviceOperatingStatus("storage")).toBe("idle");
      expect(host.queries.getDeviceOperatingStatus("power")).toBe("normal");
      expect(host.queries.getDeviceRuntimeStatus("storage")?.slotItems).toContainEqual(
        expect.objectContaining({ itemType: "item_copper_ore", count: 7 }),
      );
    } finally {
      host.dispose();
    }
    expect(() => readSimulationSnapshot(host)).toThrow("disposed");
  });

  it("refreshes query topology and removes stale device results", async () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/engine-boundary/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("engine-boundary-topology", [
    //       createEntity("storage", "storager_1", 0, 0),
    //       createEntity("power", "power_diffuser_1", 4, 0),
    //     ])
    const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/engine-boundary/scene-02-engine-boundary-topology-9097583b.schema7.json"));
    const documentStore = createSnapshotStore(document);
    const workspace = createHeadlessWorkspace(document, createRegistryContract());
    if (workspace.editor === null) throw new Error("Expected headless editor");
    workspace.editor = { ...workspace.editor, document: documentStore };
    const host = createSimulationHost(workspace, { engineKind, workerMode: "runtime" });
    try {
      await host.actions.start();
      host.actions.pause();
      expect(host.queries.getDeviceOperatingStatus("storage")).toBe("idle");
      expect(host.queries.getDeviceRuntimeStatus("storage")).not.toBeNull();
      const replacement = createEntity("replacement", "storager_1", 4, 0, 180, {
        "storageSlotGroups[0].slots[0].initialItemType": "item_iron_ore",
        "storageSlotGroups[0].slots[0].initialCount": 3,
      });
      const replacementPower = createEntity("replacement-power", "power_diffuser_1", 8, 0);
      // AI-REMOVED 2026-09-14:
      // Reason: 场景构造已批量固化为带版本的蓝图文件。
      // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
      // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
      // Replacement: src/tests/fixtures/blueprints/collections-extra/simulation/engine-boundary/index.json
      // Risk: Low；断言与被测动作不变。
      // Human Review: Required
      // Original code:
      // {
      //           [replacement.id]: replacement,
      //           [replacementPower.id]: replacementPower,
      //         }
      documentStore.setSnapshot({
        ...document,
        entities: loadBlueprintFromFile("src/tests/fixtures/blueprints/collections-extra/simulation/engine-boundary/scene-01-variant-1.schema7.json").entities,
        entityOrder: [replacement.id, replacementPower.id],
      });
      expect((await host.internalActions.refreshFromCurrentDocument()).status).toBe("started");
      expect(host.queries.getDeviceOperatingStatus("storage")).toBeNull();
      expect(host.queries.getDeviceOperatingStatus("replacement")).toBe("idle");
      expect(host.queries.getDeviceRuntimeStatus("storage")).toBeNull();
      expect(host.queries.getDeviceRuntimeStatus("replacement")?.slotItems).toContainEqual(
        expect.objectContaining({ itemType: "item_iron_ore", count: 3 }),
      );
    } finally {
      host.dispose();
    }
  });

  it("projects progressing and waiting-output recipes as normal and blocked", async () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/engine-boundary/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("engine-boundary-operating-status", [
    //       createEntity("grinder", "grinder_1", 0, 0, 0, {
    //         "storageSlotGroups[0].slots[0].initialItemType": "item_iron_nugget",
    //         "storageSlotGroups[0].slots[0].initialCount": 1,
    //         "storageSlotGroups[1].slots[0].initialItemType": "item_iron_powder",
    //         "storageSlotGroups[1].slots[0].initialCount": 50,
    //       }),
    //       createEntity("power", "power_diffuser_1", 4, 0),
    //     ])
    const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/engine-boundary/scene-03-engine-boundary-operating-status-83ae3b34.schema7.json"));
    const workspace = createHeadlessWorkspace(document, createRegistryContract());
    const host = createSimulationHost(workspace, { engineKind, workerMode: "runtime" });
    try {
      await host.actions.start();
      const topology = host.topology.getSnapshot();
      if (topology === null) throw new Error("Expected compiled topology");
      const progressingTick = resolveFirstTickNumberAtSimulationMilliseconds(
        topology.standardTickRate,
        500,
      );
      expect((await host.internalActions.syncToTick(progressingTick)).status).toBe("ready");
      expect(host.queries.getDeviceOperatingStatus("grinder")).toBe("normal");
      const completionTick = resolveFirstTickNumberAtSimulationMilliseconds(
        topology.standardTickRate,
        2_000,
      );
      expect((await host.internalActions.syncToTick(completionTick)).status).toBe("ready");
      expect(host.queries.getDeviceOperatingStatus("grinder")).toBe("blocked");
    } finally {
      host.dispose();
    }
  });

  it("projects a linked dark-pipe pair from the outlet transport recipe status", async () => {
    const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile(
      "src/tests/fixtures/blueprints/simulation/dark-pipe-void/scene-04-linked-dark-pipe-inlet-manual-void-cc6d9123.schema7.json",
    ));
    const workspace = createHeadlessWorkspace(document, createRegistryContract());
    const host = createSimulationHost(workspace, { engineKind, workerMode: "runtime" });
    try {
      await host.actions.start();
      const topology = host.topology.getSnapshot();
      if (topology === null) throw new Error("Expected compiled topology");
      const progressingTick = resolveFirstTickNumberAtSimulationMilliseconds(
        topology.standardTickRate,
        500,
      );
      expect((await host.internalActions.syncToTick(progressingTick)).status).toBe("ready");
      expect(host.queries.getDeviceOperatingStatus("outlet")).toBe("normal");
      expect(host.queries.getDeviceOperatingStatus("inlet")).toBe("normal");
    } finally {
      host.dispose();
    }
  });
});

describe("dense projection observation", () => {
  it("materializes full snapshots only when testkit explicitly reads them", async () => {
    const materialize = vi.spyOn(FactorioDenseProjectionStore.prototype, "materializeSnapshot");
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/engine-boundary/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("dense-lazy-snapshot", [
    //       createEntity("storage", "storager_1", 0, 0),
    //     ])
    const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/engine-boundary/scene-04-dense-lazy-snapshot-8752f8a6.schema7.json"));
    const workspace = createHeadlessWorkspace(document, createRegistryContract());
    const host = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime" });
    try {
      await host.actions.start();
      await host.actions.advancePlaybackByDeltaMs(500);
      host.queries.getStatusRuntimeJson();
      host.queries.getDocumentRuntimeStatus();
      host.queries.getDeviceOperatingStatus("storage");
      host.queries.getDeviceRuntimeStatus("storage");
      host.queries.getWarehouseStats();
      expect(materialize).not.toHaveBeenCalled();
      const snapshot = readSimulationSnapshot(host);
      expect(snapshot?.tickNumber).toBe(host.queries.getDocumentRuntimeStatus()?.tickNumber);
      expect(materialize).toHaveBeenCalledTimes(1);
    } finally {
      host.dispose();
      materialize.mockRestore();
    }
  });
});
