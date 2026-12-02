// @vitest-environment node
import { expect, it } from "vitest";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createBlueprintPlannerHost, type PlannerHostOptions } from "@/blueprint-planner/blueprint-planner-host";
import { PlannerDeterministicBranchCatalog } from "@/blueprint-planner/deterministic-branch-catalog";
import { PlannerDeterministicBranchScheduler } from "@/blueprint-planner/deterministic-branch-scheduler";
import { plannerDimensionIdentity } from "@/blueprint-planner/dimension-schedule";
import { PlannerCandidateError } from "@/blueprint-planner/model";
import { parsePlannerTaskFile } from "@/blueprint-planner/task-checkpoint";
import { readPlanningInput } from "@/scripts/eda/planning-input";
import { PlannerBatchSession } from "@/scripts/eda/planner-runner";
import fixture from "./fixtures/power-no-space.json";
import plantFixture from "./fixtures/plant-preload.json";

type Build = NonNullable<PlannerHostOptions["worker"]>["build"];
type Outline = NonNullable<Parameters<Build>[9]>;

function rejectBatch(outline: Outline, quota: number, evaluations: number, outlineInfeasible = false): never {
  throw new PlannerCandidateError("受控批次在当前尝试中没有候选", {
    strategy: "compact", seed: 9, evaluationLimit: quota, evaluations, acceptedMoves: 0,
    routingAttempts: 0, initialWireLength: 0, finalWireLength: 0, outline,
    ...(outlineInfeasible ? { outlineInfeasible: true } : { preparationRejected: evaluations === 0 }),
  });
}

const baseRequest = structuredClone(fixture.request) as BlueprintPlannerRequest;
const input: BlueprintPlannerRequest = {
  ...baseRequest,
  options: { ...baseRequest.options, initialArea: 1500, evaluationsPerRound: 5000, concurrency: 1,
    gpu: false, randomSeed: 20261130, dimensionLimits: { maxBaseLength: 70 }, deterministicSearch: true, stopAfterFirstSolution: false },
};

it("第33个候选才可搜索时，仍在同一轮实际计费且不把零提案当成证否", async () => {
  const session = new PlannerBatchSession();
  const calls: string[] = [];
  const build: Build = async (_request, _variant, _budgetMs, quota, _signal, _update, _seed, _step, _area, outline, _origin, _session, strategy) => {
    calls.push(JSON.stringify([outline, strategy?.layoutSeed]));
    expect(calls.length).toBeLessThanOrEqual(33);
    return rejectBatch(outline!, quota, calls.length === 33 ? quota : 0);
  };
  const host = createBlueprintPlannerHost(session.workspace, { storage: null, worker: { build, dispose: () => {} } });
  try {
    const id = await host.actions.importTask(host.queries.exportDraft(input));
    host.actions.continuePlanning(id, 5001, 1, false);
    await host.whenSettled();
    const completed = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(calls).toHaveLength(33);
    expect(new Set(calls).size).toBe(33);
    expect(completed.progress).toMatchObject({ status: "waiting", evaluatedProposals: 5000, roundEvaluatedProposals: 5000, activeWorkerCount: 0 });
    expect(completed.checkpoint.unspentEvaluations).toBe(1);
    expect(completed.checkpoint.branches?.selections.some(entry => entry.outlineInfeasibleGeneration !== undefined)).toBe(false);
  } finally { host.dispose(); await host.whenSettled(); await session.dispose(); }
}, 30_000);

it("普通初排连续失败覆盖完整目录后保留预算，导入续算会再次访同组合", async () => {
  const session = new PlannerBatchSession();
  const narrow: BlueprintPlannerRequest = { ...input, options: { ...input.options, initialArea: 32,
    dimensionLimits: { exactBaseLength: 8, maxSideLength: 4 } } };
  const attempts = new Map<string, Set<number>>();
  const resumedQuotas: number[] = [];
  let resumed = false, calls = 0;
  const build: Build = async (_request, _variant, _budgetMs, quota, _signal, _update, _seed, _step, _area, outline, _origin, _session, strategy) => {
    const key = strategy!.unitKey!;
    const seeds = attempts.get(key) ?? new Set<number>();
    calls++;
    expect(calls).toBeLessThanOrEqual(128);
    expect(seeds.has(strategy!.layoutSeed)).toBe(false);
    if (resumed) {
      expect(seeds.size).toBeGreaterThan(0);
      resumedQuotas.push(quota);
    }
    seeds.add(strategy!.layoutSeed);
    attempts.set(key, seeds);
    return rejectBatch(outline!, quota, resumed ? Math.min(quota, 6000) : 0);
  };
  const host = createBlueprintPlannerHost(session.workspace, { storage: null, worker: { build, dispose: () => {} } });
  try {
    let id = await host.actions.importTask(host.queries.exportDraft(narrow));
    host.actions.continuePlanning(id, 5000, 1, false);
    await host.whenSettled();
    const paused = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(paused.progress).toMatchObject({ status: "waiting", evaluatedProposals: 0, activeWorkerCount: 0 });
    expect(paused.checkpoint.unspentEvaluations).toBe(5000);
    expect(paused.checkpoint.branches?.selections.some(entry => entry.outlineInfeasibleGeneration !== undefined)).toBe(false);
    const parallel = paused.checkpoint.parallel!;
    const catalog = new PlannerDeterministicBranchCatalog({ units: parallel.dimensionSchedule!.units!,
      shards: parallel.shards, owned: parallel.ownedShards });
    expect(catalog.count).toBeGreaterThan(0n);
    expect(BigInt(attempts.size)).toBe(catalog.count);
    expect(calls).toBe(attempts.size);

    await host.actions.deleteTask(id);
    id = await host.actions.importTask(paused);
    host.actions.continuePlanning(id, 1, 1, false);
    await host.whenSettled();
    const retained = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(calls).toBe(attempts.size);
    expect(retained.progress).toMatchObject({ status: "waiting", evaluatedProposals: 0, activeWorkerCount: 0 });
    expect(retained.checkpoint.unspentEvaluations).toBe(5001);
    expect(retained.checkpoint.branches?.selections.at(-1)).toMatchObject({
      used: 0, closed: false, selection: { baseQuota: 5000, quota: 10000 },
    });

    resumed = true;
    host.actions.continuePlanning(id, 4999, 1, false);
    await host.whenSettled();
    const after = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(resumedQuotas).toEqual([10000, 4000]);
    expect(calls).toBe(attempts.size + 2);
    expect(after.progress).toMatchObject({ status: "waiting", evaluatedProposals: 10000, roundEvaluatedProposals: 10000, activeWorkerCount: 0 });
    expect(after.checkpoint.unspentEvaluations).toBe(0);
  } finally { host.dispose(); await host.whenSettled(); await session.dispose(); }
}, 30_000);

it("超过一个短轮的已证否外框视为进展，继续派发并只扣除实际提案", async () => {
  const session = new PlannerBatchSession();
  const proofs = new Set<string>();
  let calls = 0;
  const build: Build = async (_request, _variant, _budgetMs, quota, _signal, _update, _seed, _step, _area, outline) => {
    calls++;
    if (calls <= 36) {
      const key = plannerDimensionIdentity(outline!);
      expect(proofs.has(key)).toBe(false);
      proofs.add(key);
      return rejectBatch(outline!, quota, 0, true);
    }
    return rejectBatch(outline!, quota, quota);
  };
  const host = createBlueprintPlannerHost(session.workspace, { storage: null, worker: { build, dispose: () => {} } });
  try {
    const id = await host.actions.importTask(host.queries.exportDraft(input));
    host.actions.continuePlanning(id, 5013, 1, false);
    await host.whenSettled();
    const snapshot = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(calls, snapshot.progress.message ?? undefined).toBe(37);
    expect(proofs.size).toBe(36);
    expect(snapshot.progress).toMatchObject({ status: "waiting", evaluatedProposals: 5000, activeWorkerCount: 0 });
    expect(snapshot.checkpoint.unspentEvaluations).toBe(13);
    expect(snapshot.checkpoint.branches?.selections.filter(entry => entry.outlineInfeasibleGeneration !== undefined)).toHaveLength(36);
  } finally { host.dispose(); await host.whenSettled(); await session.dispose(); }
}, 30_000);

it("真实 Dense 验收更新目标后，旧批次迟到的零提案证明不污染新代", async () => {
  const session = new PlannerBatchSession();
  const request = readPlanningInput(session.workspace.registry, plantFixture);
  let releaseCandidate!: () => void;
  const ready = new Promise<void>(resolve => { releaseCandidate = resolve; });
  let calls = 0, superseded = false, newerCalls = 0;
  let bestArea = 0;
  const build: Build = async (_request, _variant, _budgetMs, quota, signal, update, _seed, _step, area, outline) => {
    const call = calls++;
    if (call === 0) {
      const candidate = await session.planner.build(request, 0, 20_000);
      bestArea = candidate.metrics.area;
      await ready;
      candidate.search.evaluations = 1;
      update("layout", "候选布局完成", 1);
      return candidate;
    }
    if (call === 1) {
      releaseCandidate();
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
      superseded = true;
      return rejectBatch(outline!, quota, 0, true);
    }
    if (area === bestArea - 1) newerCalls++;
    return rejectBatch(outline!, quota, quota);
  };
  const host = createBlueprintPlannerHost(session.workspace, {
    storage: null, worker: { build, dispose: () => {} }, workerFactory: () => ({ build, dispose: () => {} }),
  });
  let id: string | undefined;
  try {
    id = await host.actions.importTask(host.queries.exportDraft({
      ...request, options: { ...request.options, initialArea: 4900, concurrency: 2, gpu: false, stopAfterFirstSolution: false },
    }));
    host.actions.continuePlanning(id, 25_000, 2, false);
    await host.whenSettled();
    const snapshot = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(snapshot.progress).toMatchObject({ status: "waiting", bestArea, validatedCandidateCount: 1, activeWorkerCount: 0 });
    expect(snapshot.checkpoint.parallel?.dimensionSchedule?.generation).toBe(1);
    expect(snapshot.checkpoint.branches?.selections.some(entry => entry.outlineInfeasibleGeneration !== undefined)).toBe(false);
    expect(snapshot.checkpoint.evaluations + (snapshot.checkpoint.unspentEvaluations ?? 0)).toBe(25_000);
    expect(superseded).toBe(true);
    expect(newerCalls).toBeGreaterThan(0);
  } finally {
    releaseCandidate();
    if (id) host.actions.cancel(id);
    await host.whenSettled();
    host.dispose();
    await session.dispose();
  }
}, 30_000);

it.each(["some", "all-conditional", "all-global"] as const)(
  "保留首发完整核定额度，同时检查尚未登记的可负担组合：%s", async scenario => {
  const session = new PlannerBatchSession();
  const narrow: BlueprintPlannerRequest = { ...input, options: { ...input.options, initialArea: 32,
    dimensionLimits: { exactBaseLength: 8, maxSideLength: 4 } } };
  const calls: Array<{ quota: number; unitKey?: string }> = [];
  const build: Build = async (_request, _variant, _budgetMs, quota, _signal, _update, _seed, _step, _area, outline, _origin, _session, strategy) => {
    calls.push({ quota, unitKey: strategy?.unitKey });
    return rejectBatch(outline!, quota, quota);
  };
  const createHost = () => createBlueprintPlannerHost(session.workspace, { storage: null, worker: { build, dispose: () => {} } });
  let host = createHost();
  try {
    let id = await host.actions.importTask(host.queries.exportDraft(narrow));
    host.actions.continuePlanning(id, 1, 1, false);
    await host.whenSettled();
    const saved = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    const branches = saved.checkpoint.branches!, parallel = saved.checkpoint.parallel!, schedule = parallel.dimensionSchedule!;
    const configuration = { units: schedule.units!, shards: parallel.shards, owned: parallel.ownedShards,
      baseQuota: schedule.attemptsPerTask, generation: schedule.generation, randomSeed: saved.checkpoint.randomSeed! };
    expect(branches.sequence).toBe(0);
    const inspector = new PlannerDeterministicBranchScheduler({ ...configuration, checkpoint: structuredClone(branches) });
    const firstValues = inspector.select()!.values;
    inspector.dispose();
    // 通过调度器正常登记的选中记录建立初态，版本调整模拟既有反馈提高该组合的核定额度。
    const when = scenario === "some" ? firstValues : scenario === "all-conditional" ? { source: "1" } : {};
    const adjusted = { ...branches.version, adjustments: [...branches.version.adjustments, { when, depth: 1 }] };
    branches.version = adjusted;
    branches.versions[0] = adjusted;
    const scheduler = new PlannerDeterministicBranchScheduler({ ...configuration, checkpoint: branches });
    const binding = scheduler.select()!;
    scheduler.dispose();
    expect(binding.quota).toBe(schedule.attemptsPerTask * 2);

    host.dispose();
    host = createHost();
    id = await host.actions.importTask(saved);
    host.actions.continuePlanning(id, schedule.attemptsPerTask - 1, 1, false);
    await host.whenSettled();
    const current = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    const selected = current.checkpoint.branches!.selections;
    expect(current.progress).toMatchObject({ status: "waiting", activeWorkerCount: 0 });
    expect(selected[0]).toMatchObject({ selection: { quota: binding.quota }, used: 0, closed: false });
    if (scenario === "some") {
      expect(calls).toEqual([{ unitKey: expect.any(String), quota: schedule.attemptsPerTask }]);
      expect(calls[0]!.unitKey).not.toBe(binding.strategy.unitKey);
      expect(current.checkpoint.evaluations).toBe(schedule.attemptsPerTask);
      expect(current.checkpoint.unspentEvaluations).toBe(0);
      return;
    }
    const catalog = new PlannerDeterministicBranchCatalog(configuration);
    expect(calls).toEqual([]);
    expect(BigInt(selected.length)).toBe(scenario === "all-global" ? 1n : catalog.count);
    expect(new Set(selected.map(entry => entry.selection.combinationId)).size).toBe(selected.length);
    expect(selected.every(entry => entry.used === 0 && !entry.closed && entry.selection.quota > schedule.attemptsPerTask)).toBe(true);
    expect(current.checkpoint.unspentEvaluations).toBe(schedule.attemptsPerTask);
    host.actions.continuePlanning(id, 1, 1, false);
    await host.whenSettled();
    const retried = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
    expect(calls).toEqual([]);
    expect(retried.checkpoint.branches!.sequence).toBe(current.checkpoint.branches!.sequence);
    expect(retried.checkpoint.unspentEvaluations).toBe(schedule.attemptsPerTask + 1);
  } finally { host.dispose(); await host.whenSettled(); await session.dispose(); }
}, 30_000);
