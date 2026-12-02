import { assertManualBoundaryPositionReady } from "@/shared/geometry/manual-boundary-position";
import type { BlueprintPlannerTaskFile } from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { hasPlannerStarted } from "@/shared/planner-task";
import { restorePlannerTaskFile } from "./task-migration";
import { parsePlannerTaskFile, type PlannerBranchOrigin, type PlannerCheckpoint, type PlannerParallelCheckpoint, type PlannerShardCheckpoint } from "./task-checkpoint";
import { comparePlannerRanks } from "./quality";
import { partitionPlannerDimensions, type PlannerDimensionSchedule } from "./dimension-schedule";
import { PlannerDeterministicBranchCatalog } from "./deterministic-branch-catalog";
import { createPlannerBranchCheckpoint, type PlannerBranchSelectionRecord } from "./deterministic-branch-scheduler";
import { mergePlannerFailureSummaries } from "./failure-summary";
import type { PlannerBranchVersion } from "./deterministic-branch-rules";

type BranchShardFile = {
  readonly checkpoint: PlannerCheckpoint & { readonly parallel: PlannerParallelCheckpoint };
};

/** 已实际选中的本地序号与版本作为来源保留，合并索引仅用于统一续算。 */
function mergePlannerBranchSnapshots(files: readonly BranchShardFile[], shards: readonly PlannerShardCheckpoint[],
  schedule: PlannerDimensionSchedule): Pick<PlannerCheckpoint, "branches" | "branchOrigins" | "branchVersions"> {
  const first = files.find(file => file.checkpoint.branches)?.checkpoint.branches;
  if (!first) return {};
  if (!schedule.units) throw new Error("合并分支时缺少目标目录。");
  if (files.some(file => file.checkpoint.branches && file.checkpoint.branches.roundSize !== first.roundSize)) {
    throw new Error("离线分片的短轮长度不一致。");
  }
  const owned = shards.map(shard => shard.index);
  const catalog = new PlannerDeterministicBranchCatalog({ units: schedule.units, shards, owned });
  const fork = files[0]!.checkpoint.parallel.branchFork;
  const forkSequence = fork?.sequence ?? 0;
  const sharedScope = `shared/${fork?.fingerprint ?? "initial"}`;
  const merged = createPlannerBranchCheckpoint(schedule.generation, first.roundSize, undefined, catalog.parameters);
  const sources = files.toSorted((a, b) => Math.min(...a.checkpoint.parallel.ownedShards) - Math.min(...b.checkpoint.parallel.ownedShards))
    .map(({ checkpoint: point }) => ({ point, owner: new Set(point.parallel.ownedShards), sequences: new Map<number, number>() }));
  const history = new Map<number, { record: PlannerBranchSelectionRecord; origin?: PlannerBranchOrigin }>();
  const branchOrigins: Record<string, PlannerBranchOrigin> = {};
  const branchVersions: Record<string, PlannerBranchVersion[]> = {};
  let nextSequence = forkSequence;
  for (const { point, owner, sequences } of sources) {
    const source = point.branches;
    if (!source) continue;
    const scope = `${point.parallel.branchFork?.fingerprint ?? "initial"}/${[...owner].sort((a, b) => a - b).join(",")}`;
    Object.assign(branchVersions, point.branchVersions);
    branchVersions[scope] = source.versions;
    if (forkSequence > 0 && !branchVersions[sharedScope]) {
      const sharedVersions = source.versions.filter(version => version.firstSequence <= forkSequence);
      if (sharedVersions.length) branchVersions[sharedScope] = sharedVersions;
    }
    merged.cycle = Math.max(merged.cycle, source.cycle + 1);
    merged.lastLeaseToken = Math.max(merged.lastLeaseToken, source.lastLeaseToken);
    for (const entry of source.selections) {
      const { selection } = entry;
      if (!owner.has(selection.owner)) continue;
      const sequence = selection.sequence <= forkSequence ? selection.sequence : ++nextSequence;
      if (history.has(sequence)) throw new Error("离线分支包含重复选择。");
      const origin = point.branchOrigins?.[selection.sequence] ?? {
        scope: selection.sequence <= forkSequence ? sharedScope : scope,
        generation: selection.generation, sequence: selection.sequence, cycle: selection.cycle,
        round: selection.round, version: selection.version,
      };
      const record = { ...entry, selection: { ...selection, sequence } };
      sequences.set(selection.sequence, sequence);
      history.set(sequence, { record, origin });
      merged.combinations[selection.combinationId] ??= { ...source.combinations[selection.combinationId]! };
      if (!record.closed && !catalog.accepts(record.selection)) {
        merged.combinations[selection.combinationId]!.balance += record.selection.quota - record.used;
        record.closed = true;
      }
    }
  }
  if (history.size !== nextSequence) throw new Error("离线分支缺少共同起点的选择记录。");
  for (const { record, origin } of [...history.values()].sort((a, b) => a.record.selection.sequence - b.record.selection.sequence)) {
    merged.selections.push(record);
    if (origin) branchOrigins[record.selection.sequence] = origin;
  }
  for (const { owner, sequences } of sources) for (const index of owner) {
    const shard = shards[index]!;
    if (!shard.pendingBranch) continue;
    const sequence = sequences.get(shard.pendingBranch.sequence);
    if (sequence === undefined) throw new Error("离线分片的待验收候选缺少原始分支选择。");
    shard.pendingBranch = { ...shard.pendingBranch, sequence };
  }
  merged.sequence = nextSequence;
  // 离线各范围的短轮相互独立；后续封存把合并实绩整体视作已知证据，不把重排索引当成共同历史。
  merged.version = { ...merged.version, firstSequence: nextSequence + 1 };
  merged.versions[0] = merged.version;
  merged.feedbackRound = Math.floor(nextSequence / merged.roundSize);
  merged.feedbackBaseline = nextSequence;
  return { branches: merged, branchOrigins, branchVersions };
}

/** 独立分片的已提交检查点合并；跨机器没有可信的全局事件时钟，只记录合并时的准确总计数。 */
export async function mergePlannerTaskFiles(values: readonly BlueprintPlannerTaskFile[], registry: RegistryContract): Promise<BlueprintPlannerTaskFile> {
  if (values.length < 1) throw new Error("至少提供一个分片任务。");
  const files = [];
  // AI-REMOVED 2026-11-20:
  // Reason: 绝对模式不允许在离线合并入口静默忽略不完整条件。Trigger: REQ-051模式订正。
  // Evidence: position非null但free/自动方向原本不参与求解。Replacement: 下方逐任务执行前提复核。
  // Risk: 非法绝对任务需回编辑器补齐条件后再合并。Human Review: Required。
  // Original code:
  // for (const value of values) files.push(await restorePlannerTaskFile(value, registry));
  for (const value of values) {
    const file = await restorePlannerTaskFile(value, registry);
    assertManualBoundaryPositionReady(file.request.manualLayout);
    files.push(file);
  }
  const first = files[0]!;
  const base = first.checkpoint.parallel;
  if (!base) throw new Error("任务没有分片检查点。");
  const selected = new Map<number, PlannerShardCheckpoint>();
  for (const file of files) {
    const parallel = file.checkpoint.parallel;
    if (!parallel || parallel.count !== base.count || parallel.originTaskId !== base.originTaskId
      || parallel.requestKey !== base.requestKey || parallel.baseAttempt !== base.baseAttempt
      || parallel.baseVariant !== base.baseVariant
      || file.checkpoint.randomSeed !== first.checkpoint.randomSeed
      || parallel.baseEvaluations !== base.baseEvaluations
      || parallel.baseValidatedCandidates !== base.baseValidatedCandidates
      || parallel.branchFork?.sequence !== base.branchFork?.sequence
      || parallel.branchFork?.fingerprint !== base.branchFork?.fingerprint) throw new Error("分片任务不是同一计算起点。");
    for (const index of parallel.ownedShards) {
      if (selected.has(index)) throw new Error(`分片 ${index} 重复，不能合并。`);
      selected.set(index, structuredClone(parallel.shards[index]!));
    }
  }
  if (selected.size !== base.count) throw new Error(`分片不完整：已收到 ${selected.size}/${base.count}。`);
  const shards = Array.from({ length: base.count }, (_, index) => selected.get(index)!);
  const attempt = base.baseAttempt + shards.reduce((sum, shard) => sum + shard.attempts, 0);
  const evaluations = base.baseEvaluations + shards.reduce((sum, shard) => sum + shard.evaluations, 0);
  const ranked = files.filter(file => file.checkpoint.best !== null).sort((a, b) => {
    const candidateA = a.checkpoint.best!.candidate, candidateB = b.checkpoint.best!.candidate;
    return comparePlannerRanks({ area: candidateA.metrics.area,
      outputStashCount: candidateA.search.quality?.outputStashCount,
      secondary: candidateA.search.quality?.secondary ?? candidateA.metrics.score },
    { area: candidateB.metrics.area, outputStashCount: candidateB.search.quality?.outputStashCount,
      secondary: candidateB.search.quality?.secondary ?? candidateB.metrics.score });
  });
  const winner = ranked[0];
  const best = winner?.checkpoint.best ?? null;
  const result = winner?.checkpoint.result ?? null;
  // 离线进程可能独立发现不同面积；合并采用胜出目标的唯一分配，异目标游标不能拼接。
  const selectedSchedule = winner?.checkpoint.parallel?.dimensionSchedule ?? files.map(file => file.checkpoint.parallel?.dimensionSchedule)
    .find(candidate => candidate && (!best || candidate.targetArea === best.candidate.metrics.area));
  const hasJointBranches = files.length > 1 && files.some(file => file.checkpoint.branches);
  if (hasJointBranches && !selectedSchedule) throw new Error("离线分支缺少统一续算的目标目录。");
  const schedule = selectedSchedule && hasJointBranches ? { ...selectedSchedule,
    generation: Math.max(...files.map(file => file.checkpoint.parallel?.dimensionSchedule?.generation ?? 0)) + 1 } : selectedSchedule;
  if (schedule) {
    const dimensions = partitionPlannerDimensions(schedule.targetArea, schedule.minimum, schedule.warehousePorts,
      schedule.inclusive, schedule.boundaryLength, schedule.limits, schedule.manualPosition, schedule.warehouseSides, schedule.boundaryMinimum);
    for (const shard of shards) {
      const source = files.find(file => file.checkpoint.parallel!.ownedShards.includes(shard.index))!.checkpoint.parallel!;
      const sameTarget = source.dimensionSchedule?.targetArea === schedule.targetArea
        && source.dimensionSchedule.minimum.width === schedule.minimum.width
        && source.dimensionSchedule.minimum.height === schedule.minimum.height
        && JSON.stringify(source.dimensionSchedule.units) === JSON.stringify(schedule.units)
        && JSON.stringify(source.dimensionSchedule.manualPosition) === JSON.stringify(schedule.manualPosition);
      shard.dimensions = dimensions[shard.index]!;
      // AI-CORRECTION 2026-11-29：候选验收跨目标归原选中，旧尺寸游标仍随目录重建。
      if (!sameTarget) {
        shard.dimensionCursor = 0;
        if (!shard.pendingBranch) shard.pendingCandidate = null;
        shard.unitStates = {};
      }
    }
  } else for (const shard of shards) {
    // 新旧算法混合且胜出目标尚无分配：保留统计，下一次运行统一生成，不能拼接不同目标的清单。
    Reflect.deleteProperty(shard, "dimensions");
    Reflect.deleteProperty(shard, "dimensionCursor");
  }
  const branchState = hasJointBranches && schedule ? mergePlannerBranchSnapshots(
    files.map(file => ({ checkpoint: { ...file.checkpoint, parallel: file.checkpoint.parallel! } })), shards, schedule)
    : { branches: first.checkpoint.branches, branchOrigins: first.checkpoint.branchOrigins, branchVersions: first.checkpoint.branchVersions };
  const taskId = base.originTaskId;
  const initialAreas = new Set(files.flatMap(file => file.progress.initialArea === undefined ? [] : [file.progress.initialArea]));
  if (initialAreas.size > 1) throw new Error("分片的初始面积基准不一致。");
  const merged: BlueprintPlannerTaskFile = {
    ...first, taskId,
    checkpoint: { ...first.checkpoint, ...branchState, attempt, evaluations, best, roundEvaluationBudget: undefined,
      unspentEvaluations: files.reduce((sum, file) => sum + (file.checkpoint.unspentEvaluations ?? 0), 0),
      unspentEvaluationsOwner: shards[0]?.index,
      failureSummary: mergePlannerFailureSummaries(files.map(file => ({ summary: file.checkpoint.failureSummary,
        ownedShards: file.checkpoint.parallel!.ownedShards }))),
      result: result ? { ...result, taskId, folderId: null } : null,
      savedBlueprintId: null, pendingCandidate: null, legacyHistoryLength: 0,
      parallel: { ...base, dimensionSchedule: schedule, branchFork: undefined, ownedShards: shards.map(shard => shard.index), shards } } satisfies PlannerCheckpoint,
    progress: { ...first.progress, taskId, status: "waiting", estimatedProgress: null,
      planningStarted: files.some(file => hasPlannerStarted(file.progress)),
      initialArea: initialAreas.values().next().value,
      elapsedMs: Math.max(...files.map(file => file.progress.elapsedMs)),
      evaluatedProposals: evaluations, roundEvaluatedProposals: 0, candidateCount: attempt,
      validatedCandidateCount: base.baseValidatedCandidates + shards.reduce((sum, shard) => sum + shard.validatedCandidates, 0),
      bestArea: best?.candidate.metrics.area ?? null,
      areaHistory: best ? [{ evaluatedProposals: evaluations, bestArea: best.candidate.metrics.area }] : [],
      message: "分片结果已合并，可以继续计算或保存蓝图。" },
  };
  return parsePlannerTaskFile(merged, registry);
}
