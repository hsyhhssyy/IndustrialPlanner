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
// Replacement: src/tests/fixtures/blueprints/simulation/pipe-phase-gating/index.json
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


describeSimulationEngineMatrix("pipe phase gating host contract", (engineKind) => {
  it("只在 500ms 门禁相位的第一 tick 接收运行时补入的液体", async () => {
    const registry = createRegistryContract();
    const document = createWorldDocumentFromBlueprint(createLiquidPhaseGatingBlueprint());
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
        entityId: "source",
        storageGroupId: "liquid_storage",
        slotId: "slot_1",
        itemType: "item_liquid_water",
        count: 1,
        ignoreStock: false,
      });
      expect(hasHostTransfer(host, "device:source", "device:pipe")).toBe(false);

      const halfSecondTick = resolveFirstTickNumberAtSimulationMilliseconds(
        standardTickRate!,
        500,
      );
      expect((await host.internalActions.syncToTick(halfSecondTick)).status).toBe("ready");
      expect(hasHostTransfer(host, "device:source", "device:pipe")).toBe(true);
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
 * 管道相位门禁（液体版）端到端测试。
 *
 * 与传送带版（belt-phase-gating）对照：
 *   - 传送带族（BeltFamily）在 2026-07-23 重构后失去门禁（回归，测试应失败）；
 *   - 管道设备族（PipeFamily）始终有门禁 `(standardTick - 1) % transferUnitTicks === 0`，
 *     transferUnitTicks = min(round(0.5×20), 20) = 10，合法相位为 tick 1、11、21…
 *   （本测试用于证明管道门禁在端到端仍生效，作为修复传送带门禁时不回归的对照。）
 *
 * 设备差异：`liquid_storager_1` 是单槽单口（1 进 1 出），无法像协议储存箱那样
 * 用"第二槽位 + 第二条管道"复刻。因此场景改为：源槽位初始为空（管道空闲），
 * 在非门禁时刻 tick 5 注入液体，验证管道要等到 10 tick 相位点 tick 11 才接收。
 */
function createLiquidPhaseGatingBlueprint() {
  // AI-REMOVED 2026-09-14:
  // Reason: 场景构造已批量固化为带版本的蓝图文件。
  // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
  // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
  // Replacement: src/tests/fixtures/blueprints/simulation/pipe-phase-gating/index.json
  // Risk: Low；断言与被测动作不变。
  // Human Review: Required
  // Original code:
  // createBlueprint("pipe-phase-gating", [
  //     createEntity("source", "liquid_storager_1", 0, 0, 180),
  //     createEntity("pipe", "pipe_straight_1x1", 3, 1),
  //     createEntity("sink", "liquid_storager_1", 4, 0, 180),
  //   ])
  return loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/pipe-phase-gating/scene-01-pipe-phase-gating-c9ec427f.schema7.json");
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
