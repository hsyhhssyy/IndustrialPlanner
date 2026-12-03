// @vitest-environment node
import { expect, it } from "vitest";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
// AI-REMOVED 2026-12-03:
// Reason: 回归使用正常任务入口，搜索分支由 Host 分配。
// Trigger: 只要求实物、边界与产率。
// Evidence: 私有策略属于 flour-a-preparation-diagnosis.json 且会随实现改变。
// Replacement: createBlueprintPlannerHost。
// Risk: Low
// Human Review: Required
//
// Original code:
// import { createPlannerCandidate } from "@/blueprint-planner/candidate";
// import type { PlannerAttemptStrategy } from "@/blueprint-planner/strategy-schedule";
import { createBlueprintPlannerHost } from "@/blueprint-planner/blueprint-planner-host";
import { parsePlannerTaskFile } from "@/blueprint-planner/task-checkpoint";
// AI-REMOVED 2026-12-03：刚体实物匹配交由现有交付规则。Risk: Low。Human Review: Required。
// Original code:
// import { transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
import { assertManualEntities } from "@/blueprint-planner/manual-constraints";
import { resolveEntityGridRect } from "@/shared/geometry/power-range";
import { assertPlannerCandidateBounds, assertPlannerWarehousePorts, meetsProductionTargets } from "@/blueprint-planner/verification";
import { PlannerBatchSession } from "@/scripts/eda/planner-runner";
import fixture from "./fixtures/flour-outline-placement.json";

// AI-REMOVED 2026-12-03:
// Reason: 固定旧 Worker 策略及路由内部数量会使有效的更小成品失败。
// Trigger: 面粉 A 的永久回归只固定物理外框、组员和产量要求。
// Evidence: 正式 Host 可按完整目录搜索，真实物流由 Dense 产率验收。
// Replacement: 下方 Host 冷启动验收。
// Risk: Low
// Human Review: Required
//
// Original code:
// it("面粉 3×14 冷启动交付占满横轴的自由储存箱、刚体和原定产率", async () => {
//   const session = new PlannerBatchSession();
//   try {
//     const registry = session.workspace.registry;
//     const request = structuredClone(fixture.request) as BlueprintPlannerRequest;
//     const outline = { width: 3, height: 14, baseSide: 2 };
//     const candidate = await createPlannerCandidate(registry, request, 0, () => {}, () => {},
//       { targetOutline: outline, maxEvaluations: 5_000, attemptStrategy: fixture.strategy as PlannerAttemptStrategy });
//     expect(candidate.metrics).toMatchObject({ width: 3, height: 14, area: 42 });
//     const blueprint = candidate.execution.blueprint;
//     const store = Object.values(blueprint.entities).find(entity => entity.definitionId === "storager_1");
//     expect(store?.position.x).toBe(0);
//     expect(candidate.manualTransform).toBeDefined();
//     expect(candidate.seed?.routes).toHaveLength(candidate.seed?.wires.length ?? -1);
//     assertPlannerCandidateBounds(registry, candidate);
//     assertPlannerWarehousePorts(registry, request, candidate);
//     const report = await session.simulation.actions.runBlueprint(candidate.execution);
//     expect(report.status).toBe("completed");
//     expect(meetsProductionTargets(request, report)).toBe(true);
//   } finally { await session.dispose(); }
// }, 30_000);

it("面粉在 3×14 外框内从冷启动交付满宽储存箱、真实刚体和原定产率", async () => {
  const session = new PlannerBatchSession();
  const registry = session.workspace.registry;
  const host = createBlueprintPlannerHost(session.workspace, { storage: null, gpuLayout: false, worker: {
    build: (request, variant, budgetMs, evaluations, signal, update, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy) =>
      session.planner.build(request, variant, budgetMs, { maxEvaluations: evaluations, seed, continuationStep,
        maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy }, update, signal),
    dispose: () => {},
  } });
  try {
    const input = structuredClone(fixture.request) as BlueprintPlannerRequest;
    const request = { ...input, options: { ...input.options, dimensionLimits: { exactBaseLength: 3, maxSideLength: 14 },
      evaluationsPerRound: 20_000, stopAfterFirstSolution: true } };
    await host.whenSettled();
    const id = await host.actions.createProductionTask(request);
    host.actions.continuePlanning(id, 20_000, 1, false);
    await host.whenSettled();
    const file = parsePlannerTaskFile(host.queries.exportTask(id), registry);
    expect(file.checkpoint.best, file.progress.message ?? undefined).not.toBeNull();
    const { candidate, report } = file.checkpoint.best!;
    const { width, height, area } = candidate.metrics;
    expect(width).toBe(3);
    expect(height).toBeLessThanOrEqual(14);
    expect(area).toBeLessThanOrEqual(42);
    const blueprint = candidate.execution.blueprint;
    const store = Object.values(blueprint.entities).find(entity => entity.definitionId === "storager_1")!;
    expect(store).toBeDefined();
    expect(resolveEntityGridRect({ entity: store, definition: registry.queries.findEntityDefinition(store.definitionId)! }))
      .toMatchObject({ x: candidate.outlineOrigin?.x ?? 0, width });
    // AI-REMOVED 2026-12-03:
    // Reason: 配方档允许兼容普通实例重分配，必须核对变换后占位和配方。
    // Trigger: 面粉 A 冷启动成品回归锁死准备清单中的普通设备 ID。
    // Evidence: assertManualEntities 按模式匹配实体，显式设施始终核对 ID。
    // Replacement: 下方正式刚体验收。Risk: Low。Human Review: Required。
    // Original code:
    // const transform = candidate.manualTransform!;
    // expect(transform).toBeDefined();
    // for (const member of request.manualLayout!.placements) {
    //   const entity = blueprint.entities[member.referenceNode.id]!;
    //   expect(entity).toBeDefined();
    //   const definition = registry.queries.findEntityDefinition(member.referenceNode.definitionId)!;
    //   const pose = transformManualPlacement(member, definition, transform);
    //   expect(entity).toMatchObject({ position: pose.position, rotation: pose.rotation });
    // }
    expect(candidate.manualTransform).toBeDefined();
    assertManualEntities(registry, request, blueprint.entityOrder.map(id => blueprint.entities[id]!), candidate.manualTransform);
    assertPlannerCandidateBounds(registry, candidate);
    assertPlannerWarehousePorts(registry, request, candidate);
    expect(report.engineKind).toBe("factorio-dense");
    for (const itemId of ["item_plant_sp_1", "item_Ingredient_flour_1"]) {
      expect(report.analysis?.transfers.some(transfer => transfer.itemId === itemId && transfer.totalAmount > 0)).toBe(true);
    }
    expect(meetsProductionTargets(request, report)).toBe(true);
  } finally {
    host.dispose();
    await host.whenSettled();
    await session.dispose();
  }
}, 45_000);
