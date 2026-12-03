// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { SimulationBlueprintRunReport } from "@/domain/simulation";
import { createRegistryContract } from "@/registry";
import type { PlannerCandidate } from "@/blueprint-planner/candidate";
import { createBlueprintPlannerHost } from "@/blueprint-planner/blueprint-planner-host";
import { createPlainNode } from "@/blueprint-planner/placement";
import { PlanningBudgetExhausted } from "@/blueprint-planner/model";
import { readPlanningInput } from "@/scripts/eda/planning-input";
import plant from "./fixtures/plant-preload.json";
import { plannerRequestKey } from "@/blueprint-planner/search-seed";

const workerBuild = vi.hoisted(() => vi.fn());
const listBlueprintDirectory = vi.hoisted(() => vi.fn());
const createBlueprintFolder = vi.hoisted(() => vi.fn());
const saveBlueprintDocument = vi.hoisted(() => vi.fn());

vi.mock("@/blueprint-planner/worker-client", () => ({
  PlannerWorkerClient: class {
    build = workerBuild;
    dispose(): void {}
  },
}));

vi.mock("@/blueprint-planner/verification", async importOriginal => ({
  ...await importOriginal<typeof import("@/blueprint-planner/verification")>(),
  meetsOperatingLimits: () => true,
  meetsProductionTargets: () => true,
}));

vi.mock("@/shared/storage/blueprint-storage", () => ({
  listBlueprintDirectory,
  createBlueprintFolder,
  saveBlueprintDocument,
}));

function candidate(area: number): PlannerCandidate {
  // Host状态机仍使用受控报告；几何使用Registry真实储存箱，避免空蓝图假成品。
  const entity = createPlainNode(createRegistryContract(), "storager_1", `host-round-${area}`, "product").entity;
  return {
    supplyAudit: { operatingLimits: [], splitterCount: 0, bufferedAdmissions: 0 },
    search: {
      seed: 0, evaluationLimit: 1_000, outline: { width: 10, height: area / 10, baseSide: 2 }, evaluations: 1,
      acceptedMoves: 0, routingAttempts: 0, initialWireLength: 0, finalWireLength: 0,
    },
    execution: {
      blueprint: createBlueprintDocument({
        name: `候选 ${area}`, baseId: "wuling_protocol_core", initialGridPoint: { x: 0, y: 0 },
        // AI-CORRECTION 2026-11-21：原空布局造样改为真实完整占地，状态机断言不变。
        // Original code: entities: {}, entityOrder: [], slotLinks: [],
        entities: { [entity.id]: entity }, entityOrder: [entity.id], slotLinks: [],
      }),
      scene: { externalEntities: [], externalSlotLinks: [], initialSlots: [], powerMode: "infinite" },
      probes: [], warmupSeconds: 0, observationSeconds: 60, inventorySampleCount: 1,
      maxWallTimeMs: 1_000, activeActivityIds: [],
    },
    metrics: { width: 10, height: area / 10, area, entityCount: 1, productionDeviceCount: 0,
      gasDiffuserCount: 0, additionalGasDiffuserCount: 0, score: area },
    connections: [],
  };
}

describe("EDA Host 多轮规划", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listBlueprintDirectory.mockResolvedValue({ folders: [{ folderId: "auto", name: "自动规划" }] });
    createBlueprintFolder.mockResolvedValue({ folderId: "auto", name: "自动规划" });
    saveBlueprintDocument.mockResolvedValue({});
  });

  it("手动保存后仍可反复继续，并只在出现新最优结果时允许再次保存", async () => {
    const first = candidate(100), improved = candidate(90);
    workerBuild
      .mockResolvedValueOnce(first).mockRejectedValueOnce(new PlanningBudgetExhausted())
      .mockResolvedValueOnce(first).mockRejectedValueOnce(new PlanningBudgetExhausted())
      .mockResolvedValueOnce(improved).mockRejectedValueOnce(new PlanningBudgetExhausted());
    const report: SimulationBlueprintRunReport = {
      status: "completed", engineKind: "factorio-dense", simulationSeconds: 60, observationSeconds: 60, elapsedMs: 1,
      probes: [], inventorySamples: [], deviceStatuses: [], diagnostics: [],
    };
    const simulation = { actions: { stop: vi.fn(), runBlueprint: vi.fn().mockResolvedValue(report) } };
    const workspace = {
      registry: createRegistryContract(), simulation, audio: null, blueprintPlanner: null,
      state: {}, app: null, editor: null, render: null, sync: null,
    } as unknown as WorkspaceContract;
    const host = createBlueprintPlannerHost(workspace, { storage: null });
    const request = readPlanningInput(workspace.registry, plant);

    try {
      const taskId = host.actions.start(request);
      await vi.waitFor(() => expect(host.queries.getTask()?.status).toBe("waiting"));
      expect(host.queries.getTask()?.bestArea).toBe(100);
      expect(host.queries.getResult(taskId)?.folderId).toBeNull();
      expect(host.queries.getResult(taskId)?.metrics.area).toBe(100);

      const saving = host.actions.save(taskId);
      await expect(host.actions.importTask(host.queries.exportTask(taskId))).rejects.toThrow("已有任务");
      await saving;
      expect(host.queries.getTask()?.status).toBe("completed");
      expect(host.queries.getResult(taskId)?.metrics.area).toBe(100);
      await expect(host.actions.save(taskId)).rejects.toThrow("当前没有可保存的新结果");

      host.actions.continuePlanning(taskId, 20_000);
      await vi.waitFor(() => expect(host.queries.getTask()?.status).toBe("completed"));
      expect(host.queries.getResult(taskId)?.metrics.area).toBe(100);

      host.actions.continuePlanning(taskId, 30_000);
      await vi.waitFor(() => expect(host.queries.getTask()?.status).toBe("waiting"));
      expect(host.queries.getTask()?.bestArea).toBe(90);
      await host.actions.save(taskId);
      expect(host.queries.getTask()?.status).toBe("completed");
      expect(host.queries.getResult(taskId)?.metrics.area).toBe(90);

      // 2026-10-02：Worker 按布局批次领取额度；找到最佳后缩小单批预算并换尺寸。
      // AI-CORRECTION 2026-10-10：用户要求统一分配；有最优后每批上限 40k，最后一批取本轮剩余次数。
      // AI-CORRECTION 2026-10-10：用户新分片规则将每次领取上限固定为 X=5000。
      // AI-CORRECTION 2026-10-29：候选提前返回消耗 1 次，恢复时只领取该单元剩余的 4,999 次。
      expect(workerBuild.mock.calls.map((call) => call[3])).toEqual([5000, 5000, 5000, 4999, 4999, 5000]);
      // AI-CORRECTION 2026-10-29：显式组合生成新请求对象；规范化生产约束必须保持相同，执行预算不进入指纹。
      expect(new Set(workerBuild.mock.calls.map((call) => plannerRequestKey(call[0]))).size).toBe(1);
      expect(saveBlueprintDocument).toHaveBeenCalledTimes(2);
    } finally {
      host.dispose();
    }
  });
});
