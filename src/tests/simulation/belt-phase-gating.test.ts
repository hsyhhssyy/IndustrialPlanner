import { loadBlueprintFromFile } from "./blueprint-test-helpers";
import { readSimulationSnapshot } from "@/simulation/testkit";
import { expect, it } from "vitest";

import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { createRegistryContract } from "@/registry";
import { createSnapshotStore } from "@/shared/snapshot/snapshot-store";
import { createSimulationHost, type SimulationHost } from "@/simulation/simulation-host";
// AI-REMOVED 2026-09-14:
// Reason: 场景构造已批量固化为带版本的蓝图文件。
// Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
// Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
// Replacement: src/tests/fixtures/blueprints/simulation/belt-phase-gating/index.json
// Risk: Low；断言与被测动作不变。
// Human Review: Required
// Original code:
// import {
//   createBlueprint,
//   createEntity,
//   createWorldDocumentFromBlueprint,
//   resolveFirstTickNumberAtSimulationMilliseconds,
// } from "./blueprint-test-helpers";
import { createWorldDocumentFromBlueprint, resolveFirstTickNumberAtSimulationMilliseconds } from "./blueprint-test-helpers";
import { describeSimulationEngineMatrix } from "./simulation-engine-matrix";


describeSimulationEngineMatrix("belt phase gating host contract", (engineKind) => {
  it("只在 1000ms 门禁相位的第一 tick 接收运行时补入的物品", async () => {
    const registry = createRegistryContract();
    const document = createWorldDocumentFromBlueprint(createBeltPhaseGatingBlueprint());
    const host = createSimulationHost(createHostWorkspace(document, registry), {
      engineKind,
      workerMode: "runtime",
    });

    try {
      await host.actions.start();
      host.actions.pause();
      const standardTickRate = host.topology.getSnapshot()?.standardTickRate;
      expect(standardTickRate).toBeDefined();

      const zeroMillisecondTick = resolveFirstTickNumberAtSimulationMilliseconds(
        standardTickRate!,
        0,
      );
      expect((await host.internalActions.syncToTick(zeroMillisecondTick)).status).toBe("ready");
      await host.actions.patchRuntimeSlot({
        entityId: "storage",
        storageGroupId: "storage_slot_2",
        slotId: "slot_1",
        itemType: "item_copper_ore",
        count: 1,
        ignoreStock: false,
      });

      const halfSecondTick = resolveFirstTickNumberAtSimulationMilliseconds(
        standardTickRate!,
        500,
      );
      expect((await host.internalActions.syncToTick(halfSecondTick)).status).toBe("ready");
      expect(hasHostTransfer(host, "device:storage", "device:belt2")).toBe(false);

      const oneSecondTick = resolveFirstTickNumberAtSimulationMilliseconds(
        standardTickRate!,
        1_000,
      );
      expect((await host.internalActions.syncToTick(oneSecondTick)).status).toBe("ready");
      expect(hasHostTransfer(host, "device:storage", "device:belt2")).toBe(true);
      // AI-REMOVED 2026-09-08:
      // Reason: internal refresh 只刷新拓扑，不会把 Host runningState 切到 start，随后 patchRuntimeSlot 会被忽略。
      // Trigger: Legacy 与 Dense Host 门禁用例均未观察到运行时补货。
      // Evidence: 两个 Host 的 patchRuntimeSlot 都在 runningState === "stop" 时直接返回。
      // Replacement: host.actions.start() 后 pause，再按毫秒相位同步。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // const started = await host.internalActions.refreshFromCurrentDocument();
      // expect(started.status).toBe("started");
      //
      // AI-REMOVED 2026-09-08:
      // Reason: 公共 start() 返回 Promise<void>，不存在可读取的 status 字段。
      // Trigger: Host 门禁用例运行时报 Cannot read properties of undefined。
      // Evidence: SimulationContract.actions.start 的返回契约为 void。
      // Replacement: await host.actions.start()；启动成功由随后存在 topology 和 ready tick 共同验证。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // const started = await host.actions.start();
      // expect(started.status).toBe("started");
    } finally {
      host.dispose();
    }
  });
});

/**
 * 传送带相位门禁端到端测试（真实仿真引擎，不 mock）。
 *
 * 背景：传送带族本应在 `(standardTick - 1) % transferUnitTicks === 0`（transferUnitTicks=20）
 * 的相位点才接收/发送物品。2026-07-23 重构后 phase-gated 门禁只认 PipeFamily，
 * 传送带被排除出门禁（回归）。
 *
 * 场景（用户要求）：
 *   协议储存箱 `storage` 两个输出口各接一条传送带：
 *     belt1 ← storage 槽位1（初始放物品 A），belt2 ← storage 槽位2。
 *   tick 1（相位点）belt1 接走 A；
 *   tick 5（非门禁时刻）通过 patch-runtime-slot 向 storage 槽位2 放入物品 B；
 *   因传送带相位门禁，belt2 不能立即在 tick 6 接收 B，必须等到下一个 20 tick 相位点 tick 21。
 */
function createBeltPhaseGatingBlueprint() {
  // AI-REMOVED 2026-09-14:
  // Reason: 场景构造已批量固化为带版本的蓝图文件。
  // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
  // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
  // Replacement: src/tests/fixtures/blueprints/simulation/belt-phase-gating/index.json
  // Risk: Low；断言与被测动作不变。
  // Human Review: Required
  // Original code:
  // createBlueprint("belt-phase-gating", [
  //     createEntity("storage", "storager_1", 0, 0, 0, {
  //       "storageSlotGroups[0].slots[0].initialItemType": "item_iron_ore",
  //       "storageSlotGroups[0].slots[0].initialCount": 1,
  //     }),
  //     createEntity("belt1", "belt_straight_1x1", 0, -1, 270),
  //     createEntity("sink1", "storager_1", 0, -4, 0),
  //     createEntity("belt2", "belt_straight_1x1", 1, -1, 270),
  //     createEntity("sink2", "storager_1", 1, -4, 0),
  //   ])
  return loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/belt-phase-gating/scene-01-belt-phase-gating-23fe80d1.schema7.json");
}

function createHostWorkspace(
  document: ReturnType<typeof createWorldDocumentFromBlueprint>,
  registry: RegistryContract,
): WorkspaceContract {
  return {
    state: createWorkspaceState(),
    registry,
    app: null,
    editor: {
      document: createSnapshotStore(document),
      state: {} as never,
      queries: {} as never,
      actions: {} as never,
    },
    render: null,
    simulation: null,
    sync: null,
    audio: null,
    blueprintPlanner: null,
  };
}

function hasHostTransfer(
  host: SimulationHost,
  sourceDeviceId: string,
  targetDeviceId: string,
): boolean {
  return readSimulationSnapshot(host)?.transfers.some((transfer) =>
    transfer.sourceSlotId.includes(sourceDeviceId)
    && transfer.targetSlotId.includes(targetDeviceId)
  ) ?? false;
}
