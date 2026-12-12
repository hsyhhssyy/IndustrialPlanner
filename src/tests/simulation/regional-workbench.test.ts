import { describe, expect, it } from "vitest";

import { createWorldDocument } from "@/domain/document/world-document";
import { createRegistryContract } from "@/registry";
import { REGIONAL_BASE_ID, REGIONAL_BUILDING_ID, REGIONAL_DRAFT_ID } from "@/shared/simulation-engine";
import { STANDARD_TICK_RATE_PER_SECOND } from "@/simulation/contracts";
import { createRegionalWorkerRuntime } from "@/simulation/regional-workbench/worker-runtime";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createHeadlessWorkspace } from "./blueprint-runner";

describe("白垩洲草稿箱仿真", () => {
  it("区域 Worker 加载草稿建筑并按收到的步数推进", () => {
    const registry = createRegistryContract();
    const runtime = createRegionalWorkerRuntime(registry);

    expect(runtime({
      type: "regional-initialize",
      baseId: REGIONAL_DRAFT_ID,
      definitionIds: [REGIONAL_BUILDING_ID, "sp_hub_1"],
    })).toEqual({ type: "regional-state", buildingCount: 1, tickNumber: 0 });

    expect(runtime({ type: "regional-advance", steps: 7 }))
      .toEqual({ type: "regional-state", buildingCount: 1, tickNumber: 7 });

    expect(runtime({ type: "regional-advance", steps: 1 }))
      .toEqual({ type: "regional-state", buildingCount: 1, tickNumber: 8 });
  });

  it("区域 Worker 拒绝从白垩洲正式场景启动", () => {
    const runtime = createRegionalWorkerRuntime(createRegistryContract());

    expect(() => runtime({
      type: "regional-initialize", baseId: REGIONAL_BASE_ID, definitionIds: [],
    })).toThrow("The requested base has no regional simulation engine.");
  });

  it("白垩洲草稿提供自己的倍速并使用该倍率设置目标推进速率", () => {
    const registry = createRegistryContract();
    const workspace = createHeadlessWorkspace(createWorldDocument({ baseId: REGIONAL_DRAFT_ID }), registry);
    const host = createSimulationHost(workspace);

    try {
      expect(host.engineKind).toBe("regional");
      expect(host.speedOptions).toEqual([4, 16, 64, 128]);
      expect(host.state.simulationSpeed).toBe(4);

      host.actions.setSimulationSpeed(64);
      expect(host.state.simulationSpeed).toBe(64);
      expect(host.queries.getPerformanceDiagnostics().targetTickPerSecond).toBe(64 * STANDARD_TICK_RATE_PER_SECOND);

      expect(() => host.actions.setSimulationSpeed(2)).toThrow("Unsupported simulation speed");
      expect(host.state.simulationSpeed).toBe(64);
    } finally {
      host.dispose();
    }
  });
});
