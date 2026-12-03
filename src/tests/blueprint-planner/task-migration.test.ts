import type { WorldEntity } from "@/domain/document/world-document";
import { prepareManualLayout } from "@/blueprint-planner/manual-layout";
import { assertPlannerWarehousePorts } from "@/blueprint-planner/verification";
import { EDGES, getPlannerPorts, opposite } from "@/blueprint-planner/geometry";
import liveTasks from "./fixtures/live-v1.6.1.2-tasks.json";
// @vitest-environment node
import { expect, it, vi } from "vitest";
import type { BlueprintPlannerTaskFile, BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createRegistryContract } from "@/registry";
import { createBlueprintPlannerHost } from "@/blueprint-planner/blueprint-planner-host";
import { parsePlannerTaskFile, PLANNER_ALGORITHM_VERSION, type PlannerCheckpoint } from "@/blueprint-planner/task-checkpoint";
import { migrateTaskBlueprintSchemas, restorePlannerTaskFile } from "@/blueprint-planner/task-migration";
import { plannerRequestKey } from "@/blueprint-planner/search-seed";
// AI-REMOVED 2026-10-15:
// Reason: 算法更新不再迁移搜索种子。
// Trigger: 用户要求全部丢弃旧计算状态；Evidence: restorePlannerTaskFile 的统一重置分支。
// Replacement: 下方验证种子不存在及搜索池为空；Risk: Low；Human Review: Required
// Original code:
// import { plannerRequestKey, restorePlannerSeed } from "@/blueprint-planner/search-seed";
import { PlannerBatchSession } from "@/scripts/eda/planner-runner";
import { saveSuccessfulPlanning } from "@/scripts/eda/artifacts";
import legacy from "./fixtures/legacy-boundary-task.json";
import invalid from "./fixtures/legacy-boundary-invalid-task.json";
import { restorePlannerOutputRequest, resolveVerifiedPlannerOutputRequest } from "@/blueprint-planner/output-policy";
// AI-CORRECTION 2026-10-29：恢复后的真实搜索按完整 X 领取；旧累计消费、新消费和未派发尾额分别验证。

const taskFile = () => structuredClone(legacy.file) as unknown as BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };

it("历史执行引擎更名保留候选蓝图自定义配置与续算进度", () => {
  const file = taskFile();
  const best = file.checkpoint.best!;
  const customEngine = { kind: "dense-v2", ticksPerSecond: 2 };
  Object.assign(best.candidate.execution, { engine: { ...customEngine } });
  Object.assign(best.report, { engineKind: "dense-v2" });
  const blueprint = best.candidate.execution.blueprint;
  const entityId = blueprint.entityOrder[0]!;
  Object.assign(blueprint.entities[entityId]!.config, { engine: { ...customEngine } });
  const original = structuredClone(file);

  const migrated = migrateTaskBlueprintSchemas(file);
  const normalized = (migrated.checkpoint as PlannerCheckpoint).best!;
  expect(normalized.candidate.execution.engine).toEqual({ kind: "factorio-dense", ticksPerSecond: 2 });
  expect(normalized.report.engineKind).toBe("factorio-dense");
  expect(normalized.candidate.execution.blueprint.entities[entityId]!.config.engine).toEqual(customEngine);
  expect(migrated.progress).toEqual(original.progress);
  expect(migrateTaskBlueprintSchemas(JSON.parse(JSON.stringify(migrated)))).toEqual(migrated);
  expect(file).toEqual(original);
});

it.each(["startup-search-units-1", "hierarchical-module-routing-2"])("%s 的 auto 成果在迁移时重建具体种子，重复恢复不再迁移", async algorithmVersion => {
  const session = new PlannerBatchSession();
  try {
    const file = taskFile();
    Object.assign(file, { algorithmVersion, title: null });
    file.request = { ...file.request, options: { ...file.request.options, solidOutput: "auto",
      itemPolicies: [{ itemId: "item_filter_core", output: "auto" }] } };
    const original = structuredClone(file);
    const migrated = await restorePlannerTaskFile(file, session.workspace.registry,
      execution => session.simulation.actions.runBlueprint(execution));
    const seed = migrated.checkpoint.best!.candidate.seed!;
    expect(migrated.algorithmVersion).toBe(PLANNER_ALGORITHM_VERSION);
    expect(migrated.title).toBeUndefined();
    expect(migrated.request).toEqual(file.request);
    expect(seed.network.request.options).toMatchObject({ solidOutput: "stash", itemPolicies: [{ itemId: "item_filter_core", output: "stash" }] });
    expect(seed.requestKey).toBe(plannerRequestKey(restorePlannerOutputRequest(migrated.request, seed.network.request.options)));
    expect(seed.network.nodes.some(node => node.purpose === "product" && node.entity.definitionId === "storager_1")).toBe(true);
    expect(migrated.progress.evaluatedProposals).toBe(file.progress.evaluatedProposals);
    expect(migrated.progress.areaHistory).toEqual(file.progress.areaHistory);
    expect(await restorePlannerTaskFile(JSON.parse(JSON.stringify(migrated)), session.workspace.registry)).toEqual(migrated);
    expect(file).toEqual(original);
  } finally { await session.dispose(); }
});

it("具体输出选择遵守固定项，混合出口仅在原任务可表达时恢复", () => {
  const registry = createRegistryContract();
  const original = taskFile().request;
  const request = { ...original, options: { ...original.options, solidOutput: "auto" as const,
    itemPolicies: [{ itemId: "item_filter_core", output: "auto" as const }] } };
  const outputs = new Map< string, "warehouse" | "stash">([["item_filter_core", "warehouse"], ["item_copper_jar", "stash"]]);
  const resolved = resolveVerifiedPlannerOutputRequest(registry, request, outputs);
  expect(resolved.options).toMatchObject({ solidOutput: "stash", itemPolicies: [{ itemId: "item_filter_core", output: "warehouse" }] });
  expect(() => resolveVerifiedPlannerOutputRequest(registry, original, outputs)).toThrow("固定输出规则");
  const global = { ...request, options: { ...request.options, itemPolicies: [] } };
  expect(() => resolveVerifiedPlannerOutputRequest(registry, global, outputs)).toThrow("全局自动输出规则");
  const fullSide = { ...global, options: { ...global.options, warehousePortPlacement: "full-side" as const } };
  expect(resolveVerifiedPlannerOutputRequest(registry, fullSide, outputs).options).toMatchObject({ solidOutput: "warehouse",
    itemPolicies: [{ itemId: "item_copper_jar", output: "stash" }] });
  expect(request.options.solidOutput).toBe("auto");
});

it.each([false, true])("迁移立即落盘，保存失败=%s 时禁止派发且可重试原件", async fail => {
  const session = new PlannerBatchSession();
  const file = taskFile();
  file.request = { ...file.request, options: { ...file.request.options, solidOutput: "auto", evaluationsPerRound: 5000 } };
  let persisted: BlueprintPlannerTaskFile = structuredClone(file);
  let pending: BlueprintPlannerTaskFile | undefined;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const build = vi.spyOn(session.planner, "build");
  const host = createBlueprintPlannerHost(session.workspace, { roundLimit: () => 5000,
    storage: { load: async () => [file], delete: async () => {}, save: async value => {
      pending = structuredClone(value);
      await gate;
      if (fail) throw new Error("迁移落盘失败");
      persisted = structuredClone(value);
    } }, worker: { build: (request, variant, budgetMs, evaluations, signal, update, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy) => {
      expect(persisted.algorithmVersion).toBe(PLANNER_ALGORITHM_VERSION);
      expect((persisted.checkpoint as PlannerCheckpoint).best?.candidate.seed?.network.request.options.solidOutput).toBe("stash");
      return session.planner.build(request, variant, budgetMs, { maxEvaluations: evaluations, seed, continuationStep,
        maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy }, update, signal);
    }, dispose: () => {} } });
  try {
    await host.whenSettled();
    host.actions.continuePlanning(file.taskId, 5000, 1);
    await vi.waitFor(() => expect(pending).toBeDefined(), { timeout: 15_000 });
    expect(pending!.algorithmVersion).toBe(PLANNER_ALGORITHM_VERSION);
    expect((pending!.checkpoint as PlannerCheckpoint).best!.candidate.seed!.network.request.options.solidOutput).toBe("stash");
    expect(persisted).toEqual(file);
    expect(build).not.toHaveBeenCalled();
    release();
    await host.whenSettled();
    if (fail) {
      expect(host.queries.getTask(file.taskId)?.message).toContain("迁移落盘失败");
      expect(host.queries.exportTask(file.taskId)).toEqual(file);
      expect(persisted).toEqual(file);
      expect(build).not.toHaveBeenCalled();
    } else {
      expect(persisted.algorithmVersion).toBe(PLANNER_ALGORITHM_VERSION);
      expect(build).toHaveBeenCalled();
    }
  } finally { release(); host.dispose(); build.mockRestore(); await session.dispose(); }
}, 30_000);

it.each(["compact-portfolio-1", "compact-portfolio-2", "compact-breadth-1", "unknown-algorithm"])("%s：保留验收通过的最优蓝图和完整历史，丢弃计算状态", async algorithmVersion => {
  const session = new PlannerBatchSession();
  try {
    const file = { ...taskFile(), algorithmVersion };
    // 2026-10-15：未知旧算法的计算字段可以完全不可解释，不能妨碍稳定成果和历史恢复。
    if (algorithmVersion === "unknown-algorithm") {
      Object.assign(file.checkpoint, { randomSeed: -1, parallel: { shards: { obsolete: true }, originTaskId: 42 }, portfolio: { obsolete: true }, pendingCandidate: { obsolete: true } });
      Object.assign(file.checkpoint.best!.candidate, { seed: { obsolete: true }, search: { obsolete: true } });
    }
    const original = structuredClone(file);
    const migrated = await restorePlannerTaskFile(file, session.workspace.registry,
      execution => session.simulation.actions.runBlueprint(execution));
    expect(migrated.progress).toMatchObject({ evaluatedProposals: 12345, candidateCount: 7,
      validatedCandidateCount: 3, elapsedMs: 54321, startedAt: 42, roundEvaluatedProposals: 0, bestArea: 60 });
    expect(migrated.progress.areaHistory).toEqual([
      ...file.progress.areaHistory!,
    ]);
    const best = migrated.checkpoint.best!;
    expect(best.candidate.metrics).toMatchObject({ width: 6, height: 10, area: 60, entityCount: 9 });
    expect(best.report).toMatchObject({ status: "completed", engineKind: "factorio-dense" });
    expect(best.report.probes[0]!.perMinute).toBeGreaterThanOrEqual(60);
    expect(Object.values(best.candidate.execution.blueprint.entities).some(entity => entity.definitionId.startsWith("log_hongs_bus"))).toBe(false);
    expect(best.candidate.execution.scene.externalEntities.some(entity => entity.definitionId === "log_hongs_bus")).toBe(true);
    // 2026-11-07：启动前迁移现在从真实验收重建新种子；仍不恢复旧算法缓存。
    expect(best.candidate.seed?.requestKey).toBe(plannerRequestKey(migrated.request));
    expect(best.candidate.seed?.network.nodes.length).toBeGreaterThan(0);
    expect(migrated.checkpoint.randomSeed).toBeUndefined();
    expect(migrated.checkpoint.parallel).toBeUndefined();
    expect(migrated.checkpoint.portfolio.pools).toEqual([]);
    expect(migrated.checkpoint.result!.metrics).toEqual(best.candidate.metrics);
    expect(migrated.checkpoint.savedBlueprintId).toBe(file.checkpoint.savedBlueprintId);
    expect(await restorePlannerTaskFile(JSON.parse(JSON.stringify(migrated)), session.workspace.registry)).toEqual(migrated);
    expect(file).toEqual(original);
    if (algorithmVersion === "unknown-algorithm") {
      const host = createBlueprintPlannerHost(session.workspace, { storage: null, roundLimit: () => 5000,
        worker: { build: (request, variant, budgetMs, evaluations, signal, update, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy) =>
          session.planner.build(request, variant, budgetMs, { maxEvaluations: evaluations, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy }, update, signal),
        dispose: () => {} } });
      try {
        const id = await host.actions.importTask(file);
        host.actions.continuePlanning(id, 10000, 1);
        await host.whenSettled();
        const resumed = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
        // AI-REMOVED 2026-11-14:
        // Reason: 用户继续计算后允许得到严格更小的正式成果，不能断言原面积不变。
        // Trigger: v13 真实续算得到面积 54，旧断言要求 60。
        // Evidence: normal run-BsgDLA；迁移本身仍保持原面积与完整历史。
        // Replacement: 下方最优不退化、结果一致、真实验产和历史前缀断言。
        // Risk: Low；不改种子、预算或迁移前断言。Human Review: Required。
        // Original code:
        // expect(resumed.progress.bestArea).toBe(60);
        expect(resumed.progress.bestArea).toBeLessThanOrEqual(60);
        expect(resumed.progress.bestArea).toBe(resumed.checkpoint.result!.metrics.area);
        expect(resumed.checkpoint.best!.report.probes[0]!.perMinute).toBeGreaterThanOrEqual(60);
        // AI-CORRECTION 2026-11-30：REQ-004 保留本次 10,000 次授权，单轮执行至多 5,000。
        // Original code: expect(resumed.progress.evaluatedProposals! + (resumed.checkpoint.unspentEvaluations ?? 0)).toBe(12345 + 5000);
        expect(resumed.progress.roundEvaluatedProposals).toBeLessThanOrEqual(5000);
        expect(resumed.progress.evaluatedProposals! + (resumed.checkpoint.unspentEvaluations ?? 0)).toBe(12345 + 10000);
        expect(resumed.checkpoint.parallel?.baseVariant).toBe(0);
        // AI-REMOVED 2026-11-14:
        // Reason: 续算得到更小成果时会追加历史，原历史作为前缀完整保留。
        // Trigger/Evidence: 上述 v13 真实缩面积结果。
        // Replacement: 下方前缀相等；parsePlannerTaskFile 继续核验新曲线及计数。
        // Risk: Low。Human Review: Required。
        // Original code:
        // expect(resumed.progress.areaHistory).toEqual(file.progress.areaHistory);
        expect(resumed.progress.areaHistory!.slice(0, file.progress.areaHistory!.length)).toEqual(file.progress.areaHistory);
      } finally { host.dispose(); }
    }
    await saveSuccessfulPlanning(session.workspace.registry, `历史进度迁移-${algorithmVersion}`, best.candidate.execution.blueprint,
      file.request, { originalProgress: file.progress, migrated, engineKind: "factorio-dense", ticksPerSecond: 2 });
  } finally { await session.dispose(); }
}, 60_000);

it("缺少续搜种子的旧结果仍可保留已验收最小蓝图", async () => {
  const session = new PlannerBatchSession();
  try {
    const file = taskFile();
    const { seed: _seed, ...candidate } = file.checkpoint.best!.candidate;
    file.checkpoint.best = { ...file.checkpoint.best!, candidate };
    const migrated = await restorePlannerTaskFile(file, session.workspace.registry,
      execution => session.simulation.actions.runBlueprint(execution));
    expect(migrated.progress.bestArea).toBe(60);
    expect(migrated.checkpoint.portfolio.pools).toEqual([]);
    expect(migrated.checkpoint.result!.blueprint.entityOrder).toHaveLength(9);
  } finally { await session.dispose(); }
});

it("旧自由存取线输入转换为直角，保留合格蓝图并重建种子指纹", async () => {
  const session = new PlannerBatchSession();
  try {
    const file = taskFile();
    Object.assign(file.request.options, { warehouseBus: "free" });
    const seed = file.checkpoint.best!.candidate.seed!;
    Object.assign(seed.network.request.options, { warehouseBus: "free" });
    const keyed = JSON.parse(seed.requestKey);
    keyed.options.warehouseBus = "free";
    Object.assign(seed, { requestKey: JSON.stringify(keyed) });
    const migrated = await restorePlannerTaskFile(file, session.workspace.registry,
      execution => session.simulation.actions.runBlueprint(execution));
    expect(migrated.request.options.warehouseBus).toBe("corner");
    expect(migrated.progress.bestArea).toBe(60);
    expect(migrated.checkpoint.best!.candidate.seed?.requestKey).toBe(plannerRequestKey(migrated.request));
    expect(migrated.checkpoint.portfolio.pools).toEqual([]);
  } finally { await session.dispose(); }
});

it("旧边界不合格仍保留曲线，真实 Worker 从原累计次数续算", async () => {
  const session = new PlannerBatchSession();
  const host = createBlueprintPlannerHost(session.workspace, { storage: null, roundLimit: () => 5000,
    worker: { build: (request, variant, budgetMs, evaluations, signal, update, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy) =>
      session.planner.build(request, variant, budgetMs, { maxEvaluations: evaluations, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy }, update, signal),
    dispose: () => {} } });
  try {
    const file = structuredClone(invalid.file) as unknown as BlueprintPlannerTaskFile;
    const id = await host.actions.importTask(file);
    expect(host.queries.getResult(id)?.metrics).toEqual((file.checkpoint as PlannerCheckpoint).result?.metrics);
    // AI-CORRECTION 2026-11-21：历史280尚未按新布局验收，不作为当前bestArea；曲线原值和累计计数完整保留。
    expect(file.progress.areaHistory!.some(point => point.bestArea === 280)).toBe(true);
    expect(host.queries.getTask(id)).toMatchObject({ bestArea: null, areaHistory: file.progress.areaHistory,
      evaluatedProposals: 12345, elapsedMs: 54321, candidateCount: 7 });
    host.actions.continuePlanning(id, 10000, 1);
    while (host.state.activeTaskId !== null) await new Promise(resolve => setTimeout(resolve, 20));
    const continued = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    // AI-CORRECTION 2026-11-30：REQ-004 保留本次 10,000 次授权，单轮执行至多 5,000。
    // Original code: expect(continued.checkpoint.evaluations + (continued.checkpoint.unspentEvaluations ?? 0)).toBe(12345 + 5000);
    expect(continued.progress.roundEvaluatedProposals).toBeLessThanOrEqual(5000);
    expect(continued.checkpoint.evaluations + (continued.checkpoint.unspentEvaluations ?? 0)).toBe(12345 + 10000);
    expect(continued.progress.areaHistory!.slice(0, 3)).toEqual(file.progress.areaHistory);
    expect(continued.progress.elapsedMs).toBeGreaterThan(54321);
    expect(continued.checkpoint.legacyHistoryLength).toBe(3);
  } finally { host.dispose(); await session.dispose(); }
}, 60_000);

it("旧曲线与新规则最优结果分段验证，新规则首解面积可以高于旧记录", async () => {
  const session = new PlannerBatchSession();
  try {
    const migrated = await restorePlannerTaskFile(taskFile(), session.workspace.registry,
      execution => session.simulation.actions.runBlueprint(execution));
    const input = { ...migrated, checkpoint: { ...migrated.checkpoint, legacyHistoryLength: 1 },
      progress: { ...migrated.progress, areaHistory: [{ evaluatedProposals: 100, bestArea: 20 }, { evaluatedProposals: 12345, bestArea: 60 }] } };
    expect(parsePlannerTaskFile(input, session.workspace.registry).progress.areaHistory).toEqual(input.progress.areaHistory);
    const next = await restorePlannerTaskFile({ ...input, algorithmVersion: "older-history-generation" }, session.workspace.registry,
      execution => session.simulation.actions.runBlueprint(execution));
    expect(next.progress.areaHistory).toEqual(input.progress.areaHistory);
    expect(next.checkpoint.legacyHistoryLength).toBe(2);
    expect(() => parsePlannerTaskFile({ ...input, progress: { ...input.progress,
      areaHistory: [...input.progress.areaHistory, { evaluatedProposals: 12345, bestArea: 61 }] } }, session.workspace.registry)).toThrow("面积曲线无效");
  } finally { await session.dispose(); }
});

it("启动只读取历史；用户继续时才验收持久化，刷新仍保持暂停", async () => {
  const session = new PlannerBatchSession();
  const file = taskFile();
  const records = new Map([[file.taskId, file as BlueprintPlannerTaskFile]]);
  const storage = { load: async () => structuredClone([...records.values()]),
    save: async (value: BlueprintPlannerTaskFile) => { records.set(value.taskId, structuredClone(value)); }, delete: async (id: string) => { records.delete(id); } };
  const host = createBlueprintPlannerHost(session.workspace, { storage, roundLimit: () => 5000,
    worker: { build: (request, variant, budgetMs, evaluations, signal, update, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy) =>
      session.planner.build(request, variant, budgetMs, { maxEvaluations: evaluations, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy }, update, signal),
    dispose: () => {} } });
  let reloaded: ReturnType<typeof createBlueprintPlannerHost> | undefined;
  try {
    await host.whenSettled();
    expect(records.get(file.taskId)).toEqual(file);
    expect(host.queries.getTask(file.taskId)?.status).toBe("waiting");
    host.actions.continuePlanning(file.taskId, 10000, 1);
    await host.whenSettled();
    // AI-REMOVED 2026-11-14:
    // Reason: 继续计算可改善已迁移成果；启动只读和暂停语义不要求面积保持原值。
    // Trigger: v13 真实续算由 60 缩为 54。Evidence: normal run-BsgDLA。
    // Replacement: 下方不退化与持久化成果一致性断言。
    // Risk: Low，保留历史、预算、刷新暂停断言。Human Review: Required。
    // Original code:
    // expect(host.queries.getTask(file.taskId)?.bestArea).toBe(60);
    expect(host.queries.getTask(file.taskId)?.bestArea).toBeLessThanOrEqual(60);
    await vi.waitFor(() => expect(records.get(file.taskId)!.algorithmVersion).toBe(PLANNER_ALGORITHM_VERSION));
    const persisted = parsePlannerTaskFile(records.get(file.taskId), session.workspace.registry);
    expect(persisted.progress.bestArea).toBe(persisted.checkpoint.result!.metrics.area);
    expect(persisted.checkpoint.best!.report.probes[0]!.perMinute).toBeGreaterThanOrEqual(60);
    expect(persisted.progress.areaHistory!.slice(0, file.progress.areaHistory!.length)).toEqual(file.progress.areaHistory);
    expect(host.queries.exportTask(file.taskId).progress.areaHistory).toEqual(persisted.progress.areaHistory);
    const id = await host.actions.importTask(persisted);
    expect(host.queries.getResult(id)!.blueprint.blueprintId).not.toBe(persisted.checkpoint.result!.blueprint.blueprintId);
    host.actions.continuePlanning(id, 10000, 1);
    while (host.state.activeTaskId !== null) await new Promise(resolve => setTimeout(resolve, 20));
    const continued = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    // AI-CORRECTION 2026-11-30：REQ-004 续算账面包含旧余量和全部用户授权，实际执行仍受单轮限制。
    // Original code: expect(host.queries.getTask(id)!.evaluatedProposals! + (continued.checkpoint.unspentEvaluations ?? 0))
    //   .toBe(persisted.progress.evaluatedProposals! + (persisted.checkpoint.unspentEvaluations ?? 0) + 5000);
    expect(continued.progress.roundEvaluatedProposals).toBeLessThanOrEqual(5000);
    expect(host.queries.getTask(id)!.evaluatedProposals! + (continued.checkpoint.unspentEvaluations ?? 0))
      .toBe(persisted.progress.evaluatedProposals! + (persisted.checkpoint.unspentEvaluations ?? 0) + 10000);
    // AI-REMOVED 2026-11-14:
    // Reason: 再次续算也允许缩面积，不能恢复为原固定答案。
    // Trigger/Evidence: 同上真实续算改善。Replacement: 下方比较已持久化最优及验收成果。
    // Risk: Low。Human Review: Required。
    // Original code:
    // expect(host.queries.getTask(id)!.bestArea).toBe(60);
    expect(continued.progress.bestArea).toBeLessThanOrEqual(persisted.progress.bestArea!);
    expect(continued.progress.bestArea).toBe(continued.checkpoint.result!.metrics.area);
    expect(continued.checkpoint.best!.report.probes[0]!.perMinute).toBeGreaterThanOrEqual(60);
    expect(continued.progress.areaHistory!.slice(0, persisted.progress.areaHistory!.length)).toEqual(persisted.progress.areaHistory);
    // AI-REMOVED 2026-11-04:
    // Reason: 真实续搜会从已验收成品重建当前种子，搜索池不再必须为空。
    // Trigger: 用户明确授权更新此断言，保留迁移完成时旧缓存清空及历史计数断言。
    // Evidence: seed-contraction-2 续搜生成当前网表；旧断言在正常重建后失败。
    // Replacement: 下方校验缓存请求指纹、节点及线路与当前重建种子一致。
    // Risk: Low；仅调整续搜后的预期，不放宽跨版本旧缓存清除要求。
    // Human Review: Required
    // Original code:
    // expect(parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry).checkpoint.portfolio.pools).toEqual([]);
    const rebuilt = continued.checkpoint.best!.candidate.seed!;
    expect(rebuilt).toBeDefined();
    const requestKey = plannerRequestKey(continued.request);
    expect(rebuilt.requestKey).toBe(requestKey);
    const pools = continued.checkpoint.portfolio.pools;
    expect(pools).toHaveLength(1);
    expect(pools[0]!.key).toBe(requestKey);
    expect(pools[0]!.entries).toHaveLength(1);
    const cached = pools[0]!.entries[0]!.seed;
    expect(cached.requestKey).toBe(requestKey);
    expect(plannerRequestKey(cached.network.request)).toBe(requestKey);
    expect(cached.network.nodes).toEqual(rebuilt.network.nodes);
    expect(cached.wires).toEqual(rebuilt.wires);
    host.dispose();
    reloaded = createBlueprintPlannerHost(session.workspace, { storage });
    // AI-REMOVED 2026-11-14:
    // Reason: 刷新应读取继续计算后实际持久化的最优成果，而非原始面积常量。
    // Trigger/Evidence: 同用例已将 54 正式验收并落盘。
    // Replacement: 下方与 persisted 相等，并检查等待状态和计数不增长。
    // Risk: Low。Human Review: Required。
    // Original code:
    // await vi.waitFor(() => expect(reloaded!.queries.getTask(file.taskId)?.bestArea).toBe(60));
    await vi.waitFor(() => expect(reloaded!.queries.getTask(file.taskId)?.bestArea).toBe(persisted.progress.bestArea));
    expect(reloaded.queries.getTask(file.taskId)).toMatchObject({ status: "waiting",
      evaluatedProposals: persisted.progress.evaluatedProposals });
    expect(reloaded.queries.getResult(file.taskId)).toEqual(persisted.checkpoint.result);
  } finally { reloaded?.dispose(); host.dispose(); await session.dispose(); }
}, 60_000);

it("仿真不可用时保留旧任务原文、历史与计数，不自动写入半成品", async () => {
  const file = taskFile();
  const writes: BlueprintPlannerTaskFile[] = [];
  const workspace: WorkspaceContract = { state: createWorkspaceState(), registry: createRegistryContract(),
    app: null, editor: null, render: null, simulation: null, sync: null, audio: null, blueprintPlanner: null };
  const host = createBlueprintPlannerHost(workspace, { storage: { load: async () => [file],
    save: async value => { writes.push(value); }, delete: async () => {} } });
  try {
    await host.whenSettled();
    expect(host.queries.getTask(file.taskId)?.status).toBe("waiting");
    expect(writes).toEqual([]);
    host.actions.continuePlanning(file.taskId, 10000);
    await host.whenSettled();
    expect(host.queries.getTask(file.taskId)?.status).toBe("failed");
    expect(host.queries.getTask(file.taskId)).toMatchObject({ evaluatedProposals: 12345, elapsedMs: 54321, areaHistory: file.progress.areaHistory });
    expect(host.queries.exportTask(file.taskId)).toEqual(file);
    expect(writes).toEqual([]);
  } finally { host.dispose(); }
  await Promise.resolve();
  expect(writes).toEqual([]);
});

// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: 实际继续计算期间取消的回归
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
// it("导入验收期间关闭 Host 会取消恢复，不能迟到写入任务", async () => {
//   const session = new PlannerBatchSession();
//   const host = createBlueprintPlannerHost(session.workspace, { storage: null });
//   try {
//     const pending = host.actions.importTask(taskFile());
//     await Promise.resolve();
//     host.dispose();
//     await expect(pending).rejects.toThrow();
//     expect(host.queries.listTasks()).toEqual([]);
//   } finally { host.dispose(); await session.dispose(); }
// });
it("导入不做验收；继续计算时关闭 Host，不能迟到改写任务", async () => {
  const session = new PlannerBatchSession();
  const saved: BlueprintPlannerTaskFile[] = [];
  const host = createBlueprintPlannerHost(session.workspace, { storage: { load: async () => [],
    save: async file => { saved.push(structuredClone(file)); }, delete: async () => {} } });
  const verify = vi.spyOn(session.simulation.actions, "runBlueprint");
  try {
    const id = await host.actions.importTask(taskFile());
    expect(verify).not.toHaveBeenCalled();
    const before = structuredClone(saved);
    host.actions.continuePlanning(id, 10000);
    host.dispose();
    await host.whenSettled();
    expect(saved).toEqual(before);
  } finally { host.dispose(); await session.dispose(); }
});

it("继续时验收失败可导出原件；服务恢复后可重新导入并恢复", async () => {
  const session = new PlannerBatchSession();
  const unavailable = createBlueprintPlannerHost({ ...session.workspace, simulation: null }, { storage: null });
  const available = createBlueprintPlannerHost(session.workspace, { storage: null });
  try {
    const id = await unavailable.actions.importTask(taskFile());
    expect(unavailable.queries.getTask(id)?.status).toBe("waiting");
    unavailable.actions.continuePlanning(id, 10000);
    await unavailable.whenSettled();
    expect(unavailable.queries.getTask(id)?.status).toBe("failed");
    const file = unavailable.queries.exportTask(id);
    expect(file.progress.taskId).toBe(id);
    const restoredId = await available.actions.importTask(JSON.parse(JSON.stringify(file)));
    expect(available.queries.getTask(restoredId)).toMatchObject({ status: "waiting", evaluatedProposals: 12345, elapsedMs: 54321 });
    // 保存也是明确用户操作，此时才恢复验收；只需验证恢复输出，无需再运行搜索。
    const restored = await restorePlannerTaskFile(available.queries.exportTask(restoredId), session.workspace.registry,
      request => session.simulation.actions.runBlueprint(request));
    expect(restored.checkpoint.result?.blueprint.entityOrder).toHaveLength(9);
  } finally { unavailable.dispose(); available.dispose(); await session.dispose(); }
});


it("固定南向跨版：旧24精确轴落在高度不能保best，草稿计数余量保留并可真实续算导出", async () => {
  const session = new PlannerBatchSession();
  const host = createBlueprintPlannerHost(session.workspace, { storage: null, gpuLayout: false, worker: {
    build: (request, variant, budgetMs, evaluations, signal, update, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy) =>
      session.planner.build(request, variant, budgetMs, { maxEvaluations: evaluations, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy }, update, signal),
    dispose: () => {},
  } });
  try {
    const file = taskFile(); Object.assign(file, { algorithmVersion: "hierarchical-module-routing-35" });
    file.request = { ...file.request, options: { ...file.request.options, dimensionLimits: { exactBaseLength: 24, maxSideLength: 12 },
      initialArea: 288, concurrency: 1, gpu: false, deterministicSearch: true, randomSeed: 85196838, stopAfterFirstSolution: false, stopAreaBelow: undefined },
      manualLayout: { enabled: false, mode: "recipe", orientation: "free", facilities: [], placements: [],
        boundary: { rotation: 90, position: null, assignments: [] },
        preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] } } };
    const best = file.checkpoint.best!.candidate;
    Object.assign(best, { metrics: { ...best.metrics, width: 12, height: 24, area: 288 },
      search: { ...best.search, outline: { width: 12, height: 24, baseSide: 1 } } });
    file.checkpoint.unspentEvaluations = 2500;
    const original = structuredClone(file);
    const migrated = await restorePlannerTaskFile(file, session.workspace.registry);
    expect(migrated.checkpoint.best).toBeNull(); expect(migrated.checkpoint.result).toBeNull();
    expect(migrated.request.manualLayout).toEqual(file.request.manualLayout);
    expect(migrated.checkpoint.evaluations).toBe(file.progress.evaluatedProposals);
    expect(migrated.checkpoint.attempt).toBe(file.progress.candidateCount);
    expect(migrated.checkpoint.unspentEvaluations).toBe(2500);
    expect(migrated.progress.areaHistory).toEqual(file.progress.areaHistory);
    expect(migrated.checkpoint.portfolio.pools).toEqual([]); expect(migrated.checkpoint.parallel).toBeUndefined();
    expect(file).toEqual(original);
    const id = await host.actions.importTask(JSON.parse(JSON.stringify(migrated)));
    expect(host.queries.getResult(id)).toBeNull();
    host.actions.continuePlanning(id, 5000, 1, false); await host.whenSettled();
    const exported = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(exported.checkpoint.evaluations + (exported.checkpoint.unspentEvaluations ?? 0)).toBe(file.progress.evaluatedProposals! + 2500 + 5000);
    expect(exported.request.manualLayout).toEqual(file.request.manualLayout);
    expect(["waiting", "completed"]).toContain(exported.progress.status);
    if (exported.checkpoint.best) {
      expect(exported.checkpoint.best.candidate.metrics.width).toBe(24);
      expect(exported.checkpoint.best.candidate.metrics.height).toBeLessThanOrEqual(12);
      assertPlannerWarehousePorts(session.workspace.registry, exported.request, exported.checkpoint.best.candidate);
    }
  } finally { host.dispose(); await host.whenSettled(); await session.dispose(); }
}, 60_000);

it("新版本自由旧r等价：真实首解保存后只改草稿旧方向，seed/result保持并可继续导出", async () => {
  const session = new PlannerBatchSession();
  const host = createBlueprintPlannerHost(session.workspace, { storage: null, gpuLayout: false, worker: {
    build: (request, variant, budgetMs, evaluations, signal, update, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy) =>
      session.planner.build(request, variant, budgetMs, { maxEvaluations: evaluations, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy }, update, signal),
    dispose: () => {},
  } });
  try {
    const base = taskFile().request;
    const draft: BlueprintPlannerRequest = { ...base, options: { ...base.options, dimensionLimits: { exactBaseLength: 24, maxSideLength: 12 },
      initialArea: 288, evaluationsPerRound: 20_000, concurrency: 1, gpu: false, deterministicSearch: true, randomSeed: 85196838, stopAfterFirstSolution: true },
      manualLayout: { enabled: true, mode: "recipe", orientation: "free", boundary: { rotation: 90, position: null, assignments: [] },
        facilities: [], placements: [], preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] } } };
    const preparation = await prepareManualLayout(session.workspace.registry, draft);
    const production = preparation.nodes.find(node => node.purpose === "production")!;
    const current = { ...draft, manualLayout: { ...draft.manualLayout!, preparation,
      placements: [{ referenceNode: production, position: { x: 8, y: 4 }, rotation: 0 as const }] } };
    const request = { ...current, manualLayout: { ...current.manualLayout, preparation: await prepareManualLayout(session.workspace.registry, current) } };
    const id = await host.actions.createProductionTask(request);
    host.actions.continuePlanning(id, 20_000, 1, false); await host.whenSettled();
    const first = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(first.checkpoint.best).not.toBeNull(); expect(first.checkpoint.result).not.toBeNull();

    // 同一已验收蓝图跨两个版本重验，旧分支访次与搜索缓存各自废弃。
    for (const version of ["hierarchical-module-routing-40-unified-placement", "hierarchical-module-routing-41-port-reassignment"]) {
      const old = JSON.parse(JSON.stringify(first)) as typeof first;
      Object.assign(old, { algorithmVersion: version });
      old.checkpoint.unspentEvaluations = 1250;
      const oldBest = old.checkpoint.best!;
      expect(oldBest.candidate.seed!.routes.length).toBeGreaterThan(0);
      Object.assign(oldBest.candidate.seed!, { unitKey: `${version}-combination`, groupPoseVisit: 7 });
      const oldParallel = old.checkpoint.parallel!;
      expect(oldParallel.dimensionSchedule).toBeDefined();
      let verifications = 0;
      const migrated = await restorePlannerTaskFile(old, session.workspace.registry, execution => {
        verifications++;
        return session.simulation.actions.runBlueprint(execution);
      });
      const migratedBest = migrated.checkpoint.best!;
      expect(verifications).toBeGreaterThan(0);
      expect(migrated.algorithmVersion).toBe(PLANNER_ALGORITHM_VERSION);
      expect(migratedBest.candidate.execution.blueprint.entities).toEqual(oldBest.candidate.execution.blueprint.entities);
      expect(migratedBest.candidate.manualTransform).toEqual(oldBest.candidate.manualTransform);
      expect(migratedBest.report.status).toBe("completed");
      // AI-CORRECTION 2026-12-03：成品可重建合法路线，旧版本搜索身份必须废弃。
      // Original code: expect(migratedBest.candidate.seed!.routes).toEqual([]);
      assertPlannerWarehousePorts(session.workspace.registry, migrated.request, migratedBest.candidate);
      expect(migratedBest.candidate.seed!.unitKey).toBeUndefined();
      expect(migratedBest.candidate.seed!.groupPoseVisit).toBeUndefined();
      // AI-CORRECTION 2026-12-03：允许重建当前目录，禁止旧目录和游标直接续用。
      // Original code:
      // expect(migrated.checkpoint.branches).toBeUndefined();
      // expect(migrated.checkpoint.parallel?.dimensionSchedule).toBeUndefined();
      expect(JSON.stringify(migrated.checkpoint.branches) ?? "").not.toContain(`${version}-combination`);
      expect(migrated.checkpoint.parallel?.ownedShards).toEqual(oldParallel.ownedShards);
      expect(migrated.checkpoint.parallel?.shards.map(shard => shard.evaluations)).toEqual(oldParallel.shards.map(shard => shard.evaluations));
      // AI-REMOVED 2026-12-03:
      // Reason: 当前版本可先重建有效搜索状态；上一版本的 unitKey 和摆位访次已有直接断言。
      // Trigger: 迁移回归保留计算兼容契约。Evidence: 上方成品和种子复验。
      // Replacement: 上方验证旧版本身份不再参与搜索。Risk: Low。Human Review: Required。
      // Original code:
      // expect(migrated.checkpoint.parallel?.shards.every(shard => Object.keys(shard.shapeVisits).length === 0)).toBe(true);
      expect(migrated.checkpoint.unspentEvaluations).toBe(old.checkpoint.unspentEvaluations);
      expect(migrated.progress.evaluatedProposals).toBe(old.progress.evaluatedProposals);
      expect(migrated.progress.areaHistory).toEqual(old.progress.areaHistory);
    }

    const nextRequest = { ...first.request, options: { ...first.request.options, stopAfterFirstSolution: false },
      manualLayout: { ...first.request.manualLayout!, boundary: { ...first.request.manualLayout!.boundary, rotation: 270 as const } } };
    expect(plannerRequestKey(nextRequest)).toBe(plannerRequestKey(first.request));
    const restored = await restorePlannerTaskFile({ ...first, request: nextRequest }, session.workspace.registry);
    expect(restored.checkpoint.best).toEqual(first.checkpoint.best);
    expect(restored.checkpoint.result).toEqual(first.checkpoint.result);
    const restoredId = await host.actions.importTask(restored);
    expect(host.queries.getResult(restoredId)).not.toBeNull();
    host.actions.continuePlanning(restoredId, 20_000, 1, false); await host.whenSettled();
    const exported = parsePlannerTaskFile(host.queries.exportTask(restoredId), session.workspace.registry);
    expect(exported.request.manualLayout!.boundary.rotation).toBe(270);
    expect(exported.checkpoint.best!.candidate.metrics.area).toBeLessThanOrEqual(first.checkpoint.best!.candidate.metrics.area);
    expect(exported.checkpoint.evaluations + (exported.checkpoint.unspentEvaluations ?? 0)).toBe(first.checkpoint.evaluations + (first.checkpoint.unspentEvaluations ?? 0) + 20_000);
    assertPlannerWarehousePorts(session.workspace.registry, exported.request, exported.checkpoint.best!.candidate);
  } finally { host.dispose(); await host.whenSettled(); await session.dispose(); }
}, 90_000);

it("北侧无尺寸历史成品整体对齐南侧后保住真实产率，旧缓存不复用且可续算导出", async () => {
  const session = new PlannerBatchSession();
  const host = createBlueprintPlannerHost(session.workspace, { storage: null, gpuLayout: false, worker: {
    build: (request, variant, budgetMs, evaluations, signal, update, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy) =>
      session.planner.build(request, variant, budgetMs, { maxEvaluations: evaluations, seed, continuationStep, maximumArea, targetOutline, originSeed, sessionKey, attemptStrategy }, update, signal),
    dispose: () => {},
  } });
  try {
    const file = structuredClone(liveTasks.tasks.best) as unknown as BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
    const before = structuredClone(file);
    const dockSide = (entity: WorldEntity) => {
      const definition = session.workspace.registry.queries.findEntityDefinition(entity.definitionId)!;
      const port = getPlannerPorts(session.workspace.registry, entity, definition, entity.definitionId === "loader_1" ? "input" : "output")[0]!;
      return EDGES.indexOf(opposite(port.edge));
    };
    const old = file.checkpoint.best!.candidate;
    expect(old.execution.blueprint.entityOrder.filter(id => ["unloader_1", "loader_1"].includes(old.execution.blueprint.entities[id]!.definitionId))
      .every(id => dockSide(old.execution.blueprint.entities[id]!) === 0)).toBe(true);
    const migrated = await restorePlannerTaskFile(file, session.workspace.registry, execution => session.simulation.actions.runBlueprint(execution));
    const best = migrated.checkpoint.best!; expect(best).not.toBeNull();
    expect(best.candidate.search.outline.baseSide).toBe(2); expect(best.candidate.seed!.network.baseSide).toBe(2);
    const docks = best.candidate.execution.blueprint.entityOrder.filter(id => ["unloader_1", "loader_1"].includes(best.candidate.execution.blueprint.entities[id]!.definitionId));
    expect(docks.length).toBeGreaterThan(0); expect(docks.every(id => dockSide(best.candidate.execution.blueprint.entities[id]!) === 2)).toBe(true);
    for (const target of migrated.request.plan.targets) expect(best.report.probes.find(probe => probe.id === target.itemId)!.perMinute).toBeGreaterThanOrEqual(target.perMinute);
    expect(migrated.checkpoint.parallel).toBeUndefined(); expect(migrated.checkpoint.portfolio.pools).toEqual([]);
    expect(migrated.checkpoint.evaluations).toBe(file.progress.evaluatedProposals);
    expect(migrated.checkpoint.unspentEvaluations).toBe(file.checkpoint.unspentEvaluations);
    expect(file).toEqual(before);
    const corrupt = structuredClone(migrated);
    // 整任务克隆保留共享引用；反例必须单独拆开result，保证best仍为原始已验收实体。
    Object.assign(corrupt.checkpoint.result!, { blueprint: structuredClone(corrupt.checkpoint.result!.blueprint) });
    const production = best.candidate.seed!.network.nodes.find(node => node.purpose === "production")!;
    const changedEntity = corrupt.checkpoint.result!.blueprint.entities[production.entity.id]!;
    changedEntity.rotation = ((changedEntity.rotation + 180) % 360) as typeof changedEntity.rotation;
    expect(corrupt.checkpoint.best!.candidate.execution.blueprint.entities[production.entity.id]!.rotation)
      .toBe(best.candidate.execution.blueprint.entities[production.entity.id]!.rotation);
    expect(() => parsePlannerTaskFile(corrupt, session.workspace.registry)).toThrow("与最优候选不一致");
    const id = await host.actions.importTask({ ...migrated, request: { ...migrated.request, options: { ...migrated.request.options,
      stopAfterFirstSolution: false, stopAreaBelow: undefined } } });
    expect(host.queries.getResult(id)).not.toBeNull();
    host.actions.continuePlanning(id, 5000, 1, false); await host.whenSettled();
    const exported = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(exported.checkpoint.evaluations + (exported.checkpoint.unspentEvaluations ?? 0)).toBe(migrated.checkpoint.evaluations + (migrated.checkpoint.unspentEvaluations ?? 0) + 5000);
    expect(exported.checkpoint.result).not.toBeNull();
    assertPlannerWarehousePorts(session.workspace.registry, exported.request, exported.checkpoint.best!.candidate);
  } finally { host.dispose(); await host.whenSettled(); await session.dispose(); }
}, 60_000);
