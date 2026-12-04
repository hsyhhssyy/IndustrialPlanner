// @vitest-environment node
import { expect, it } from "vitest";
import type { SimulationBlueprintRunRequest } from "@/domain/simulation";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createRegistryContract } from "@/registry";
import { createSimulationHost } from "@/simulation/simulation-host";
import { loadBlueprintFromFile } from "./blueprint-test-helpers";

const flowing = "src/tests/fixtures/blueprints/simulation/reactor-dual-fluid-output-routing/scene-01-mix-pool-1-dual-fluid-output-routing-70092e0f.schema7.json";
const blocked = "src/tests/fixtures/blueprints/simulation/storage-slot-exclusivity/scene-04-slot-exclusivity-mix-pool-1-d293e525.schema7.json";
const recipe = "r_mix_pool_liquid_xiranite_from_xiranite_powder_and_water_basic";
const product = "item_liquid_xiranite";

function request(path: string): SimulationBlueprintRunRequest {
  return {
    blueprint: loadBlueprintFromFile(path),
    scene: { externalEntities: [], externalSlotLinks: [], initialSlots: [], powerMode: "infinite" },
    probes: [{ id: "pool-out", entityIds: ["pool"], itemId: product, direction: "output" }],
    warmupSeconds: 8, observationSeconds: 8, inventorySampleCount: 5, maxWallTimeMs: 10_000, activeActivityIds: [],
    collectAnalysis: true,
  };
}

function createHost() {
  return createSimulationHost({ state: createWorkspaceState(), registry: createRegistryContract(),
    app: null, audio: null, editor: null, render: null, simulation: null, sync: null, blueprintPlanner: null },
  { engineKind: "factorio-dense", workerMode: "runtime", blueprintFactorioDenseTickRate: 2 });
}

it("Dense 按四段真实完工计数，排除预热且连续重启只记一次", async () => {
  const host = createHost();
  try {
    const input = request(flowing);
    const report = await host.actions.runBlueprint(input);
    expect(report.status).toBe("completed");
    expect(report.engineKind).toBe("factorio-dense");
    const channel = report.analysis!.channels.find(row => row.entityId === "pool" && row.channelId === "ch1");
    expect(channel?.completedCyclesByRecipe?.[recipe]).toEqual([1, 1, 1, 1]);
    expect(report.probes).toContainEqual({ id: "pool-out", amount: 4, perMinute: 30 });
    const outflows = report.analysis!.transfers.filter(row => row.itemId === product && row.sourcePortId.startsWith("device:pool/"));
    expect(outflows.reduce((total, row) => total + row.totalAmount, 0)).toBeGreaterThan(4);
    expect(outflows.reduce((total, row) => total + row.windowAmounts.reduce((sum, amount) => sum + amount, 0), 0)).toBe(4);
    const uncollected = await host.actions.runBlueprint({ ...input, collectAnalysis: false });
    expect(uncollected.analysis).toBeUndefined();
    expect(uncollected.probes).toEqual(report.probes);
  } finally {
    await host.dispose();
  }
});

it("Dense 等待满载出口时能观察配方，完工数保持为零", async () => {
  const host = createHost();
  try {
    const report = await host.actions.runBlueprint(request(blocked));
    expect(report.status).toBe("completed");
    const channel = report.analysis!.channels.find(row => row.entityId === "pool" && row.channelId === "ch1");
    expect(channel?.observedRecipeIds).toContain(recipe);
    expect(channel?.completedCyclesByRecipe).toEqual({});
    const observed = report.analysis!.recipeCombinations.find(row => row.entityId === "pool" && row.recipeIds.includes(recipe));
    expect(observed?.windowSampleCounts).toHaveLength(4);
    expect(observed?.windowSampleCounts.every(count => count > 0)).toBe(true);
    expect(report.probes).toContainEqual({ id: "pool-out", amount: 0, perMinute: 0 });
    expect(report.inventorySamples.at(-1)?.itemAmounts[product]).toBe(50);
  } finally {
    await host.dispose();
  }
});

// AI-REMOVED 2026-12-04:
// Reason: 蓝图仿真仅注册 Factorio Dense，Legacy 测试无法运行。
// Trigger: REQ016 合入主工作区仿真模块。
// Evidence: simulation/blueprint-runners.ts 中的 BLUEPRINT_RUNNERS。
// Replacement: 上方 Factorio Dense 的完工分析与关闭分析用例。
// Risk: Low
// Human Review: Required
//
// Original code:
// it("Legacy 留存配方和物流分析且省略 Dense 完工计数", async () => {
//   const host = createHost("legacy");
//   try {
//     const report = await host.actions.runBlueprint(request(flowing));
//     expect(report.status).toBe("completed");
//     expect(report.engineKind).toBe("legacy");
//     const channel = report.analysis!.channels.find(row => row.entityId === "pool" && row.channelId === "ch1");
//     expect(channel?.observedRecipeIds).toContain(recipe);
//     expect(channel?.completedCyclesByRecipe).toBeUndefined();
//   } finally {
//     await host.dispose();
//   }
// });
