import { loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";
import { describe, expect, it } from "vitest";

import { createWorldDocument, type WorldEntity } from "@/domain/document/world-document";
import type { SimulationState } from "@/domain/simulation/types/simulation-types";
import { createRegistryContract } from "@/registry";
import { createRegistryQuery } from "@/registry/registry-query";
import { resolvePresentedRecipeProgressSeconds } from "@/shared/simulation-recipe-progress";
import { compileSimulationTopology } from "@/simulation/topology/compiler";

describe("ST2-RQ-024 real tick recipe progress", () => {
  it("interpolates only progressing recipes and clamps to one real-tick interval", () => {
    const channelStatus = {
      channelId: "main",
      recipeId: "recipe:test",
      progressSeconds: 2,
      desiredSeconds: 10,
      isProgressing: true,
      state: "running" as const,
    };
    const documentStatus = {
      tickNumber: 11,
      standardTickRate: 20,
      tickRate: 4,
      totalPowerDemand: 0,
      currentPowerGeneration: 0,
      isPowerOutage: false,
      baseBatteryJoules: 0,
      baseBatteryCapacity: 0,
    };
    const simulationState = createRunningSimulationState();

    expect(resolvePresentedRecipeProgressSeconds({
      channelStatus,
      documentStatus,
      simulationState,
      elapsedWallSeconds: 0.1,
    })).toBeCloseTo(2.2);
    expect(resolvePresentedRecipeProgressSeconds({
      channelStatus,
      documentStatus,
      simulationState,
      elapsedWallSeconds: 10,
    })).toBeCloseTo(2.25);
    expect(resolvePresentedRecipeProgressSeconds({
      channelStatus: { ...channelStatus, isProgressing: false },
      documentStatus,
      simulationState,
      elapsedWallSeconds: 0.1,
    })).toBe(2);
    expect(resolvePresentedRecipeProgressSeconds({
      channelStatus,
      documentStatus,
      simulationState: { ...simulationState, runningState: "pause" },
      elapsedWallSeconds: 0.1,
    })).toBe(2);
    expect(resolvePresentedRecipeProgressSeconds({
      channelStatus: { ...channelStatus, progressSeconds: 9.9 },
      documentStatus,
      simulationState,
      elapsedWallSeconds: 10,
    })).toBe(10);
  });

  it("keeps every registry recipe duration on the half-second phase", () => {
    const registry = createRegistryContract();
    expect(registry.recipeDefinitions.filter((recipe) => (
      recipe.durationSeconds <= 0
      || !Number.isSafeInteger(recipe.durationSeconds / 0.5)
    )).map((recipe) => ({
      recipeId: recipe.id,
      durationSeconds: recipe.durationSeconds,
    }))).toEqual([]);
  });

  it("rejects recipe durations that are not exact half-second multiples", () => {
    const baseRegistry = createRegistryContract();
    const recipeDefinitions = baseRegistry.recipeDefinitions.map((recipe) =>
      recipe.id === "r_crusher_originium_powder_basic"
        ? { ...recipe, durationSeconds: 0.25 }
        : recipe);
    const registry = {
      ...baseRegistry,
      recipeDefinitions,
      queries: createRegistryQuery({
        entityDefinitions: baseRegistry.entityDefinitions,
        itemDefinitions: baseRegistry.itemDefinitions,
        recipeDefinitions,
      }),
    };
    const document = createWorldDocument({ baseId: "wuling_protocol_core" });
    const grinder: WorldEntity = {
      id: "grinder",
      definitionId: "grinder_1",
      position: { x: 0, y: 0 },
      rotation: 0,
      config: {},
      tags: [],
    };
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/document-scenes/simulation/real-tick-recipe-progress/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // { grinder }
    document.entities = loadBlueprintFromFile("src/tests/fixtures/blueprints/document-scenes/simulation/real-tick-recipe-progress/scene-01-variant-1.schema7.json").entities;
    document.entityOrder = [grinder.id];

    const topology = compileSimulationTopology({
      document,
      registry,
      poweredEntityIds: new Set(),
      simulationMode: "single-base",
    });

    expect(topology.diagnostics).toContainEqual(expect.objectContaining({
      severity: "error",
      code: "invalid-recipe-duration-phase",
      definitionId: "grinder_1",
    }));
  });
});

function createRunningSimulationState(): SimulationState {
  return {
    runningState: "start",
    simulationMode: "single-base",
    simulationSpeed: 2,
    // AI-REMOVED 2026-09-12:
    // Reason: SimulationState 测试夹具同步移除已退役的性能统计与公共缓存字段。
    // Trigger: 用户确认性能诊断改由 SimulationQuery 返回。
    // Evidence: SimulationState contract 已不再声明 statistics / bufferSize。
    // Replacement: SimulationQuery.getPerformanceDiagnostics 的宿主级测试。
    // Risk: Low。
    // Human Review: Required
    //
    // Original code:
    // statistics: {
    //   tickPerSecond: 0,
    //   targetTickPerSecond: 0,
    //   baseBatteryJoules: 0,
    //   baseBatteryCapacity: 0,
    // },
    // bufferSize: 0,
    timeline: {
      enabled: false,
      readiness: "idle",
      tickDurationSeconds: 0.5,
      rulerDurationSeconds: 300,
      windowStartTickNumber: 0,
      cursorTickNumber: 0,
      availableFromTickNumber: 0,
      availableToTickNumber: 0,
      marks: [],
      isSeeking: false,
    },
  };
}
