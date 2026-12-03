// @vitest-environment node
import { describe, expect, it } from "vitest";
import { PlannerDeterministicBranchCatalog } from "@/blueprint-planner/deterministic-branch-catalog";
import { PlannerDeterministicBranchScheduler, type PlannerBranchFeedback,
  type PlannerBranchSchedulerOptions } from "@/blueprint-planner/deterministic-branch-scheduler";
import { plannerBranchVersion, type PlannerBranchRule, type PlannerBranchRuleParameters } from "@/blueprint-planner/deterministic-branch-rules";
import { manualNodeView } from "@/blueprint-planner/manual-constraints";
import { configureManualFrame, manualFrameBounds } from "@/blueprint-planner/manual-frame";
import { createProductionNetwork } from "@/blueprint-planner/production-network";
import { meetsOperatingLimits, meetsProductionTargets, plannerOutputPerMinute } from "@/blueprint-planner/verification";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createRegistryContract } from "@/registry";
import { BlueprintExecutionClient } from "@/simulation/blueprint";
import { executeFactorioDenseBlueprint } from "@/simulation/factorio-dense/blueprint-execution";
import { loadBlueprintFromFile } from "../simulation/blueprint-test-helpers";
import { coveredPowerCandidate } from "./covered-power-candidate";
import powerFixture from "./fixtures/power-validation.json";

const wide = { width: 12, height: 8, area: 96, weight: 1 };
const tall = { ...wide, width: 8, height: 12 };
const single: PlannerBranchSchedulerOptions = {
  units: { outputs: [0], packings: ["1"], converters: [0], reductions: [], conduits: ["shared"] },
  shards: [{ index: 0, dimensions: [wide] }], owned: [0], generation: 1, randomSeed: 13,
  baseQuota: 100, roundSize: 100, rules: [],
};

describe("确定性分支目录", () => {
  it("按 2∶1∶1 分配前三个维度，跨分片逐一选完全目录并稳定恢复", () => {
    const options = {
      ...single, units: { ...single.units, conduits: ["shared", "trunk", "local"] as const, converters: [0, 1] },
      shards: [{ index: 0, dimensions: [wide] }, { index: 1, dimensions: [tall] }], owned: [0, 1],
    };
    const scheduler = new PlannerDeterministicBranchScheduler(options);
    expect(scheduler.count).toBe(12n);
    const first = Array.from({ length: 4 }, () => scheduler.select()!);
    expect(first.map(choice => choice.primaryAxis)).toEqual(["dimension", "conduit", "converter", "dimension"]);
    const restored = new PlannerDeterministicBranchScheduler({ ...options, checkpoint: JSON.parse(JSON.stringify(scheduler.checkpoint)) });
    const tail = Array.from({ length: 8 }, () => scheduler.select()!);
    expect(Array.from({ length: 8 }, () => restored.select())).toEqual(tail);

    const cycle = [...first, ...tail];
    expect(new Set(cycle.map(choice => choice.combinationId)).size).toBe(12);
    expect(new Set(cycle.map(choice => choice.owner))).toEqual(new Set([0, 1]));
    expect(cycle.map(choice => [choice.dimension.width, choice.values.conduit, choice.values.converter]).sort()).toEqual(
      [8, 12].flatMap(width => ["0", "1", "2"].flatMap(conduit => ["0", "1"].map(converter => [width, conduit, converter]))).sort());
    expect(scheduler.select()).toMatchObject({ sequence: 13, cycle: 2 });
  });

  it("按仓库口和输出组合展开合法装箱，计入默认分支并排除无解口数", () => {
    const dimensions = [1, 2, 3, 4, 5].map(storageCount => ({ ...wide, storageCount }));
    const scheduler = new PlannerDeterministicBranchScheduler({ ...single,
      shards: [{ index: 0, dimensions }],
      units: { ...single.units, outputBranches: { fixedStorageCount: 1, fixedPacking: "1", decisions: [
        { itemId: "a", ports: 1, stashPacking: "2" }, { itemId: "b", ports: 2, stashPacking: "3" },
      ] } },
    });
    expect(scheduler.count).toBe(12n);
    const coverage = Array.from({ length: 12 }, () => {
      const { dimension, values } = scheduler.select()!;
      return `${dimension.storageCount}/${values.output}/${values.packing}`;
    });
    expect(coverage.sort()).toEqual([
      "1/0/0", "1/0/1", "1/0/2", "1/0/3", "1/0/4", "1/0/5", "2/2/0", "2/2/1", "2/2/2",
      "3/1/0", "3/1/1", "4/3/0",
    ]);
  });

  it("允许后续规则使用前序判断，优先级只改变排名，深度只改变新增额度", () => {
    const options = { ...single, shards: [{ index: 0, dimensions: [wide, tall] }],
      units: { ...single.units, conduits: ["shared", "local"] as const, converters: [0, 1] } };
    const preliminary: PlannerBranchRule = { id: "preliminary", judge: () => ({ adjustments: [
      { when: { conduit: "2" }, priority: 4 }, { when: { converter: "0" }, priority: -3 },
    ] }) };
    const joint: PlannerBranchRule = { id: "joint", judge: (_observations, prior) => ({ adjustments: [
      { when: { conduit: "2", converter: "1" }, priority: prior.preliminary?.adjustments?.[0]?.priority ?? 0 },
    ] }) };
    const depth: PlannerBranchRule = { id: "depth", judge: () => ({ adjustments: [
      { when: { conduit: "2", converter: "1" }, depth: -0.5 },
    ] }) };
    const unadjusted = new PlannerDeterministicBranchScheduler(options).select()!;
    const priorityOnly = new PlannerDeterministicBranchScheduler({ ...options, rules: [preliminary, joint] }).select()!;
    const both = new PlannerDeterministicBranchScheduler({ ...options, rules: [preliminary, joint, depth] }).select()!;
    expect(priorityOnly.combinationId).not.toBe(unadjusted.combinationId);
    expect(priorityOnly).toMatchObject({ values: { conduit: "2", converter: "1" }, priority: 8, added: 100, quota: 100 });
    expect(both).toMatchObject({ combinationId: priorityOnly.combinationId, priority: 8, added: 50, quota: 0 });
    const catalog = new PlannerDeterministicBranchCatalog(options);
    const neutral = plannerBranchVersion([], [], 0, 1);
    const first = catalog.best("dimension", 0n, neutral)!;
    expect(first.ord).toBe("0");
    catalog.noteSelection(first);
    expect(catalog.best("dimension", 0n, neutral)).toMatchObject({ dimension: first.dimension, ord: "1" });
  });

  it("保留超过安全整数的组合身份和分片归属，可直接选到尾部组合", () => {
    const last = (1n << 60n) - 1n;
    const options = { ...single,
      units: { ...single.units, reductions: Array.from({ length: 60 }, (_, index) => `source-${index}`) },
      shards: [{ index: 0, dimensions: [wide] }, { index: 1 }], owned: [0, 1],
    };
    const version = plannerBranchVersion([], [], 0, 1);
    const whole = new PlannerDeterministicBranchCatalog(options);
    expect(whole.count).toBe(1n << 60n);
    const tail = whole.best("reduction", last, version)!;
    expect(tail).toMatchObject({ ord: last.toString(), values: { reduction: last.toString() } });
    const owner = new PlannerDeterministicBranchCatalog({ ...options, owned: [tail.owner] });
    const other = new PlannerDeterministicBranchCatalog({ ...options, owned: [1 - tail.owner] });
    expect(owner.count + other.count).toBe(whole.count);
    expect(owner.best("reduction", last, version)?.combinationId).toBe(tail.combinationId);
    expect(other.best("reduction", last, version)).toBeUndefined();
  });
});

describe("确定性分支调度", () => {
  it("跨覆盖周期按选中封存短轮，等待或重试时仍可登记，异步版本只用于之后登记", async () => {
    const feedback: PlannerBranchFeedback[] = [];
    const publish = new Map<number, () => void>();
    const scheduler = new PlannerDeterministicBranchScheduler({ ...single, roundSize: 3,
      shards: [{ index: 0, dimensions: [wide] }, { index: 1, dimensions: [tall] }], owned: [0, 1],
      evaluateFeedback: (snapshot, calculate) => new Promise(resolve => {
        feedback.push(snapshot);
        publish.set(snapshot.round, () => resolve(calculate()));
      }),
    });
    expect(scheduler.claim(0, 0)).toBeUndefined();
    expect(scheduler.claim(1, 100)).toBeUndefined();
    const first = scheduler.select()!;
    const firstSlice = scheduler.claim(first.owner, 25)!;
    expect(scheduler.settle(firstSlice, { used: 25, outcome: "cancelled" })).toBe(true);
    const retry = scheduler.claim(first.owner, 100)!;
    expect(retry).toMatchObject({ selection: first, cursor: 25, quota: 75 });
    expect(scheduler.checkpoint.sequence).toBe(1);

    expect(scheduler.select()).toMatchObject({ sequence: 2, round: 1, cycle: 1, version: 0 });
    expect(scheduler.select()).toMatchObject({ sequence: 3, round: 1, cycle: 2, version: 0 });
    expect(feedback[0]).toEqual({ round: 1, observations: [], parameterKey: expect.any(String) });
    publish.get(1)!();
    await Promise.resolve();
    expect(scheduler.select()).toMatchObject({ sequence: 4, round: 2, cycle: 2, version: 1 });
    scheduler.select();
    scheduler.select();
    expect(feedback[1]).toMatchObject({ round: 2, observations: [{ attempts: 25, outcomes: { cancelled: 1 } }] });
    expect(scheduler.settle(retry, { used: 75, outcome: "candidate" })).toBe(true);
    expect(scheduler.recordVerification(first.sequence, "verified", 1)).toBe(true);
    expect(scheduler.recordVerification(first.sequence, "verified", 1)).toBe(false);

    expect(scheduler.select()).toMatchObject({ sequence: 7, round: 3, version: 1 });
    expect(scheduler.select()).toMatchObject({ sequence: 8, round: 3, version: 1 });
    publish.get(2)!();
    await Promise.resolve();
    expect(scheduler.select()).toMatchObject({ sequence: 9, round: 3, version: 2 });
    expect(feedback[1]?.observations[0]).toMatchObject({ attempts: 25, verifications: {} });
    expect(feedback[2]).toMatchObject({ round: 3, observations: [{ attempts: 100, verifications: { verified: 1 } }] });
    for (let sequence = 10; sequence <= 13; sequence++) {
      expect(scheduler.select()).toMatchObject({ sequence, version: 2 });
    }
    publish.get(3)!();
    await Promise.resolve();
    expect(scheduler.select()).toMatchObject({ sequence: 14, round: 5, version: 3 });
    scheduler.select();
    publish.get(5)!();
    await Promise.resolve();
    publish.get(4)!();
    await Promise.resolve();
    expect(scheduler.select()).toMatchObject({ sequence: 16, round: 6, version: 5 });
    expect(scheduler.checkpoint.versions.map(version => [version.round, version.firstSequence])).toEqual(
      [[0, 1], [1, 4], [2, 9], [3, 14], [5, 16]]);
    expect(scheduler.selection(1)).toMatchObject({ version: 0, quota: 100 });
  });

  it("同一反馈版本在两个长宽只调整命中组合，已登记的额度与版本保持原值", async () => {
    const publish = new Map<number, () => void>();
    const scheduler = new PlannerDeterministicBranchScheduler({ ...single, roundSize: 2,
      shards: [{ index: 0, dimensions: [wide] }, { index: 1, dimensions: [tall] }], owned: [0, 1],
      units: { ...single.units, converters: [0, 1] },
      rules: [{ id: "measured", judge: observations => ({ adjustments: observations.some(entry => entry.attempts > 0)
        ? [{ when: { converter: "1" }, priority: 5, depth: 0.5 }] : [] }) }],
      evaluateFeedback: (snapshot, calculate) => new Promise(resolve => {
        publish.set(snapshot.round, () => resolve(calculate()));
      }),
    });
    const first = scheduler.select()!;
    expect(scheduler.settle(scheduler.claim(first.owner, 100)!, { used: 100, outcome: "failed" })).toBe(true);
    const queued = scheduler.select()!;
    publish.get(1)!();
    await Promise.resolve();
    scheduler.select();
    scheduler.select();
    publish.get(2)!();
    await Promise.resolve();

    const current = Array.from({ length: 4 }, () => scheduler.select()!);
    expect(new Set(current.filter(choice => choice.values.converter === "1").map(choice => choice.dimension.width)))
      .toEqual(new Set([8, 12]));
    for (const choice of current) {
      expect(choice).toMatchObject(choice.values.converter === "1"
        ? { cycle: 2, version: 2, priority: 5, added: 150 } : { cycle: 2, version: 2, priority: 0, added: 100 });
    }
    expect(scheduler.claim(queued.owner, 100)).toMatchObject({ selection: queued, quota: 100 });
    expect(queued).toMatchObject({ sequence: 2, version: 0, quota: 100 });
  });

  it("规则选择前读取实际组合目录，重配后恢复的旧反馈沿用封存时的目录", async () => {
    const judged: PlannerBranchRuleParameters[] = [];
    const rule: PlannerBranchRule = { id: "catalog", judge: (_observations, _prior, parameters) => {
      judged.push(parameters);
      return {};
    } };
    const outputBranches = { fixedStorageCount: 1, fixedPacking: "1", decisions: [{ itemId: "a", ports: 1, stashPacking: "2" }] };
    const scheduler = new PlannerDeterministicBranchScheduler({ ...single, roundSize: 1, rules: [rule],
      shards: [{ index: 0, dimensions: [{ ...wide, storageCount: 1 }, { ...tall, storageCount: 2 }] }],
      units: { ...single.units, converters: [0, 2], outputBranches },
      evaluateFeedback: () => new Promise(() => {}),
    });
    expect(scheduler.checkpoint.sequence).toBe(0);
    expect(judged).toHaveLength(1);
    expect(judged[0]).toMatchObject({ combinationCount: "6", outputs: outputBranches,
      frames: [
        { values: { width: "12", height: "8", storageCount: "1" }, combinations: "4" },
        { values: { width: "8", height: "12", storageCount: "2" }, combinations: "2" },
      ],
      domains: expect.arrayContaining([{ axis: "converter", count: "2", facts: { converter: {
        minimum: "0", maximum: "2", values: ["0", "2"],
      } } }]),
    });
    expect(Object.isFrozen(judged[0]?.frames[0]?.values)).toBe(true);
    scheduler.select();
    const updated = { ...single, generation: 2, roundSize: 1, shards: [{ index: 0, dimensions: [tall] }] };
    scheduler.reconfigure(updated);
    const resumed = new PlannerDeterministicBranchScheduler({ ...updated, rules: [rule],
      checkpoint: JSON.parse(JSON.stringify(scheduler.checkpoint)),
      evaluateFeedback: (_snapshot, calculate) => Promise.resolve(calculate()),
    });
    try {
      await Promise.resolve();
      expect(judged[1]).toStrictEqual(judged[0]);
      expect(resumed.checkpoint.version).toMatchObject({ round: 1, firstSequence: 2 });
      expect(resumed.select()).toMatchObject({ generation: 2, dimension: tall });
      expect(judged[2]).toMatchObject({ combinationCount: "1", frames: [{ values: { width: "8", height: "12" } }] });
      expect(judged[2]?.outputs).toBeUndefined();
      await Promise.resolve();
    } finally { resumed.dispose(); scheduler.dispose(); }
  });

  it("旧反馈只作用于原几何，重排或更换同宽高外框的底边仓库边与口数后不会误命中", async () => {
    const original = { ...wide, baseSide: 2, warehouseSide: 2, storageCount: 2 };
    const differentBase = { ...original, baseSide: 0 };
    const differentEdge = { ...original, warehouseSide: 0 };
    const differentPorts = { ...original, storageCount: 3 };
    const ranking: PlannerBranchRule = { id: "ranking", judge: observations => {
      const rank = observations.find(entry => entry.attempts > 0)?.values.dimension;
      return rank === undefined ? {} : { adjustments: [{ when: { dimension: rank }, priority: 12 }] };
    } };
    const depth: PlannerBranchRule = { id: "depth", judge: (_observations, prior) => {
      const learned = prior.ranking?.adjustments?.[0];
      return learned ? { adjustments: [{ when: learned.when, depth: 0.5 }] } : {};
    } };
    const publish = new Map<number, () => void>();
    const scheduler = new PlannerDeterministicBranchScheduler({ ...single, roundSize: 1, rules: [ranking, depth],
      shards: [{ index: 0, dimensions: [original] }],
      evaluateFeedback: (snapshot, calculate) => new Promise(resolve => {
        publish.set(snapshot.round, () => resolve(calculate()));
      }),
    });
    try {
      const first = scheduler.select()!;
      expect(first).toMatchObject({ dimension: original, values: { dimension: "0" }, version: 0, priority: 0, added: 100 });
      expect(scheduler.settle(scheduler.claim(first.owner, 100)!, { used: 100, outcome: "failed" })).toBe(true);
      scheduler.select();
      for (const [index, replacement] of [differentBase, differentEdge, differentPorts].entries()) {
        scheduler.reconfigure({ ...single, generation: index + 2, shards: [{ index: 0, dimensions: [replacement] }] });
        if (index === 0) {
          publish.get(2)!();
          await Promise.resolve();
        }
        expect(scheduler.select()).toMatchObject({ sequence: 3 + index, dimension: replacement,
          values: { dimension: "0" }, version: 2, priority: 0, added: 100 });
      }
      const reorderedBase = { ...differentBase, weight: 2 };
      scheduler.reconfigure({ ...single, generation: 5, shards: [{ index: 0, dimensions: [reorderedBase, original] }] });
      expect(scheduler.select()).toMatchObject({ dimension: reorderedBase, values: { dimension: "0" }, priority: 0, added: 100 });
      expect(scheduler.select()).toMatchObject({ dimension: original, values: { dimension: "1" },
        version: 2, priority: 12, added: 150 });
      expect(scheduler.selection(first.sequence)).toStrictEqual(first);
    } finally { scheduler.dispose(); }
  });

  // AI-REMOVED 2026-11-29:
  // Reason: 首排访次不再根据分片序号、分区深度或准备路径生成。
  // Trigger: 自动规划和高级约束共用生产搜索。
  // Evidence: 当前候选契约及实际约束回归。
  // Replacement: 下方以组访次验证分片、续切、重访与整组初排。
  // Risk: Low。Human Review: Required。
  // Original code:
  // it("57×53 外框复用原人工准备首值，离线和切片保持位姿，重访逐个推进偏移", () => {
  //   const outline = { width: 57, height: 53, baseSide: 2, area: 3021, weight: 1 };
  //   const previousOwners = [3, 10, 17, 24, 31];
  //   const shards = Array.from({ length: 32 }, (_, index) => ({ index, dimensions: previousOwners.includes(index) ? [outline] : [] }));
  //   const options = { ...single, shards, manualPreparationVariants: true,
  //     units: { ...single.units, partitionDepths: [0, 1, 0, 2],
  //       outputBranches: { fixedPacking: "1", decisions: [], seedByOutput: { "0": 0 } } } };
  //   const whole = new PlannerDeterministicBranchScheduler({ ...options, owned: shards.map(shard => shard.index) });
  //   const target = Array.from({ length: 4 }, () => whole.select()!).find(choice => choice.values.partition === "1")!;
  //   expect(target).toMatchObject({ owner: 9, dimension: outline, strategy: { preparationVariant: 10, partitionDepth: 1 } });
  //
  //   const offline = new PlannerDeterministicBranchScheduler({ ...options, owned: [9] });
  //   const selected = offline.select()!;
  //   expect(selected).toMatchObject({ combinationId: target.combinationId, owner: 9, strategy: target.strategy });
  //   const firstSlice = offline.claim(9, 25)!;
  //   expect(offline.settle(firstSlice, { used: 25, outcome: "cancelled" })).toBe(true);
  //   const resumed = new PlannerDeterministicBranchScheduler({ ...options, owned: [9],
  //     checkpoint: JSON.parse(JSON.stringify(offline.checkpoint)) });
  //   const secondSlice = resumed.claim(9, 100)!;
  //   expect(secondSlice).toMatchObject({ quota: 75, cursor: 25,
  //     selection: { sequence: selected.sequence, strategy: { preparationVariant: 10 } } });
  //   expect(resumed.settle(secondSlice, { used: 75, outcome: "failed" })).toBe(true);
  //   const revisited = resumed.select()!;
  //   expect(revisited).toMatchObject({ combinationId: target.combinationId, sequence: 2, cycle: 2,
  //     strategy: { preparationVariant: 11, partitionDepth: 1 } });
  //
  //   const registry = createRegistryContract();
  //   const network = createProductionNetwork(registry, powerFixture.request as BlueprintPlannerRequest);
  //   const [left, right] = network.nodes.filter(node => node.purpose === "production").slice(-2);
  //   const manualNetwork: typeof network = { ...network, request: { ...network.request,
  //     manualLayout: { enabled: true, mode: "recipe", orientation: "fixed",
  //       boundary: { position: null, rotation: 0, assignments: [] }, facilities: [],
  //       placements: [
  //         { referenceNode: manualNodeView(left!), position: { x: 0, y: 0 }, rotation: 0 },
  //         { referenceNode: manualNodeView(right!), position: { x: 54 - right!.definition.footprint.width, y: 0 }, rotation: 0 },
  //       ], preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] },
  //     } } };
  //   expect(manualFrameBounds(registry, manualNetwork.request.manualLayout!, 0)).toMatchObject({ x: 0, width: 54 });
  //   configureManualFrame(registry, manualNetwork, outline, secondSlice.selection.strategy.preparationVariant);
  //   expect(manualNetwork.manualTransform?.translation.x).toBe(3);
  //   configureManualFrame(registry, manualNetwork, outline, revisited.strategy.preparationVariant);
  //   expect(manualNetwork.manualTransform?.translation.x).toBe(0);
  // });
  it("57×53 外框在全量和离线分片上从组访次0起步，续切不变，重访推进", () => {
    const outline = { width: 57, height: 53, baseSide: 2, area: 3021, weight: 1 };
    const previousOwners = [3, 10, 17, 24, 31];
    const shards = Array.from({ length: 32 }, (_, index) => ({ index, dimensions: previousOwners.includes(index) ? [outline] : [] }));
    const options = { ...single, shards,
      units: { ...single.units, partitionDepths: [0, 1, 0, 2],
        outputBranches: { fixedPacking: "1", decisions: [], seedByOutput: { "0": 0 } } } };
    const whole = new PlannerDeterministicBranchScheduler({ ...options, owned: shards.map(shard => shard.index) });
    const target = Array.from({ length: 4 }, () => whole.select()!).find(choice => choice.values.partition === "1")!;
    expect(target).toMatchObject({ owner: 9, dimension: outline, strategy: { groupPoseVisit: 0, partitionDepth: 1 } });
    const offline = new PlannerDeterministicBranchScheduler({ ...options, owned: [target.owner] });
    const selected = offline.select()!;
    expect(selected).toMatchObject({ combinationId: target.combinationId, owner: target.owner, strategy: target.strategy });
    const firstSlice = offline.claim(target.owner, 25)!;
    expect(offline.settle(firstSlice, { used: 25, outcome: "cancelled" })).toBe(true);
    const resumed = new PlannerDeterministicBranchScheduler({ ...options, owned: [target.owner],
      checkpoint: JSON.parse(JSON.stringify(offline.checkpoint)) });
    const secondSlice = resumed.claim(target.owner, 100)!;
    expect(secondSlice).toMatchObject({ quota: 75, cursor: 25,
      selection: { sequence: selected.sequence, strategy: { groupPoseVisit: 0 } } });
    expect(resumed.settle(secondSlice, { used: 75, outcome: "failed" })).toBe(true);
    const revisited = resumed.select()!;
    expect(revisited).toMatchObject({ combinationId: target.combinationId, sequence: 2, cycle: 2,
      strategy: { groupPoseVisit: 1, partitionDepth: 1 } });

    const registry = createRegistryContract();
    const network = createProductionNetwork(registry, powerFixture.request as BlueprintPlannerRequest);
    const [left, right] = network.nodes.filter(node => node.purpose === "production").slice(-2);
    const manualNetwork: typeof network = { ...network, request: { ...network.request,
      manualLayout: { enabled: true, mode: "recipe", orientation: "fixed",
        boundary: { position: null, rotation: 0, assignments: [] }, facilities: [],
        placements: [
          { referenceNode: manualNodeView(left!), position: { x: 0, y: 0 }, rotation: 0 },
          { referenceNode: manualNodeView(right!), position: { x: 54 - right!.definition.footprint.width, y: 0 }, rotation: 0 },
        ], preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] },
      } } };
    expect(manualFrameBounds(registry, manualNetwork.request.manualLayout!, 0)).toMatchObject({ x: 0, width: 54 });
    configureManualFrame(registry, manualNetwork, outline, selected.strategy.groupPoseVisit);
    const initial = structuredClone(manualNetwork.manualTransform);
    configureManualFrame(registry, manualNetwork, outline, secondSlice.selection.strategy.groupPoseVisit);
    expect(manualNetwork.manualTransform).toEqual(initial);
    configureManualFrame(registry, manualNetwork, outline, revisited.strategy.groupPoseVisit);
    expect(manualNetwork.manualTransform?.rotation).toBe(initial?.rotation);
    expect(manualNetwork.manualTransform?.translation.x).not.toBe(initial?.translation.x);
    expect(manualNetwork.manualTransform?.translation.x).toBeGreaterThanOrEqual(0);
    expect(manualNetwork.manualTransform?.translation.x).toBeLessThanOrEqual(outline.width - 54);
    whole.dispose();
    offline.dispose();
    resumed.dispose();
  });

  it("最低深度下每次阈值跳过仍算选中，第 20 次获选将末位组合的结算记到账本", () => {
    const scheduler = new PlannerDeterministicBranchScheduler({ ...single,
      units: { ...single.units, converters: [0, 1] },
      rules: [{ id: "minimum", judge: () => ({ adjustments: [{ when: {}, depth: -100 },
        { when: { converter: "0" }, priority: 1 }] }) }],
    });
    for (let cycle = 1; cycle <= 20; cycle++) {
      const choices = [scheduler.select()!, scheduler.select()!];
      expect(new Set(choices.map(choice => choice.values.converter))).toEqual(new Set(["0", "1"]));
      expect(choices.map(choice => [choice.cycle, choice.added, choice.quota])).toEqual(
        Array.from({ length: 2 }, () => [cycle, 5, cycle === 20 ? 100 : 0]));
      if (cycle < 20) expect(scheduler.claim(0, 100)).toBeUndefined();
    }
    const attempted = [];
    for (let entry = 0; entry < 2; entry++) {
      const lease = scheduler.claim(0, 100)!;
      const solves = lease.selection.values.converter === "1";
      expect(scheduler.settle(lease, { used: 100, outcome: solves ? "candidate" : "failed" })).toBe(true);
      if (solves) expect(scheduler.recordVerification(lease.selection.sequence, "verified")).toBe(true);
      attempted.push(lease.selection.sequence);
    }
    expect(attempted).toEqual([39, 40]);
    expect(scheduler.checkpoint.selections.filter(record => record.used > 0)).toHaveLength(2);
    expect(scheduler.checkpoint.selections[39]).toMatchObject({ selection: { values: { converter: "1" } },
      used: 100, observation: { verifications: { verified: 1 } } });
    expect(scheduler.checkpoint.selections[37]).toMatchObject({ used: 0, observation: { attempts: 0, outcomes: {} } });
  });

  it("最低额度下第 20 周期的末位组合通过真实 Dense 产率与供料验收", async () => {
    const registry = createRegistryContract();
    const request = powerFixture.request as BlueprintPlannerRequest;
    const covered = coveredPowerCandidate(registry);
    const unpowered = loadBlueprintFromFile("src/tests/fixtures/blueprints/blueprint-planner/power-validation/no-pylon.schema7.json");
    const scheduler = new PlannerDeterministicBranchScheduler({ ...single,
      shards: [{ index: 0, dimensions: [{ ...covered.metrics, weight: 1 }] }],
      units: { ...single.units, converters: [0, 1] },
      rules: [{ id: "minimum", judge: () => ({ adjustments: [{ when: {}, depth: -100 },
        { when: { converter: "0" }, priority: 1 }] }) }],
    });
    for (let cycle = 1; cycle < 20; cycle++) {
      scheduler.select();
      scheduler.select();
      expect(scheduler.claim(0, 100)).toBeUndefined();
    }
    scheduler.select();
    scheduler.select();
    const executor = new BlueprintExecutionClient(registry, "runtime", { "factorio-dense": executeFactorioDenseBlueprint }, 2);
    const target = request.plan.targets[0]!;
    try {
      // 夹具提供搜索候选，额度和回执经过调度器，场景及产率交给正式 Dense 和验收规则。
      const accepted: number[] = [];
      for (const [index, blueprint] of [unpowered, covered.execution.blueprint].entries()) {
        const lease = scheduler.claim(0, 100)!;
        expect(lease).toMatchObject({ quota: 100,
          selection: { cycle: 20, sequence: 39 + index, values: { converter: String(index) } } });
        expect(scheduler.settle(lease, { used: lease.quota, outcome: "candidate" })).toBe(true);
        const report = await executor.run({ ...covered.execution, blueprint, engine: { kind: "factorio-dense", ticksPerSecond: 2 } });
        expect(report).toMatchObject({ status: "completed", engineKind: "factorio-dense" });
        const measured = plannerOutputPerMinute(request, report, target.itemId);
        const verified = meetsProductionTargets(request, report) && meetsOperatingLimits(covered.supplyAudit, report);
        if (verified) {
          expect(measured).toBeGreaterThanOrEqual(target.perMinute);
          accepted.push(lease.selection.sequence);
        } else expect(measured).toBeLessThan(target.perMinute);
        expect(scheduler.recordVerification(lease.selection.sequence, verified ? "verified" : "verificationFailed")).toBe(true);
      }
      expect(accepted).toEqual([40]);
      expect(scheduler.checkpoint.selections.slice(38).map(record => record.observation.verifications))
        .toEqual([{ verificationFailed: 1 }, { verified: 1 }]);
    } finally { executor.dispose(); }
  }, 40_000);

  it.each([[201, 399, 0], [200, 400, 0], [199, 400, 1]])(
    "新增封顶 3B，上一笔消耗 %i 后首次核定 %i 并留下 %i", (used, quota, balance) => {
      const scheduler = new PlannerDeterministicBranchScheduler({ ...single,
        rules: [{ id: "maximum", judge: () => ({ adjustments: [{ when: {}, depth: 100 }] }) }],
      });
      expect(scheduler.select()).toMatchObject({ added: 300, quota: 300 });
      expect(scheduler.settle(scheduler.claim(0, 300)!, { used, outcome: "candidate", complete: true })).toBe(true);
      const next = scheduler.select()!;
      expect(next).toMatchObject({ added: 300, quota });
      expect(scheduler.checkpoint.combinations[next.combinationId]?.balance).toBe(balance);
    });

  it("旧笔在途时可登记新笔，同一游标按序续跑，迟报与旧租约不重复扣款", () => {
    const scheduler = new PlannerDeterministicBranchScheduler(single);
    const first = scheduler.select()!;
    const running = scheduler.claim(0, 40)!;
    const next = scheduler.select()!;
    expect(next).toMatchObject({ sequence: 2, cycle: 2, added: 100, quota: 100 });
    expect(scheduler.claim(0, 100)).toBeUndefined();
    expect(scheduler.checkpoint.combinations[first.combinationId]).toMatchObject({ balance: 0, visits: 2, cursor: 0 });
    expect(scheduler.settle(running, { used: 35, outcome: "cancelled" })).toBe(true);
    const saved = JSON.parse(JSON.stringify(scheduler.checkpoint));
    const resumed = new PlannerDeterministicBranchScheduler({ ...single, checkpoint: saved });
    const finish = resumed.claim(0, 100)!;
    expect(finish).toMatchObject({ cursor: 35, quota: 65 });
    expect(finish.selection).toStrictEqual(JSON.parse(JSON.stringify(first)));
    expect(resumed.settle(finish, { used: 65, outcome: "failed" })).toBe(true);
    const second = resumed.claim(0, 100)!;
    expect(second).toMatchObject({ cursor: 100, quota: 100 });
    expect(second.selection).toStrictEqual(JSON.parse(JSON.stringify(next)));
    expect(resumed.settle(second, { used: 100, outcome: "failed" })).toBe(true);
    expect(resumed.settle(finish, { used: 65, outcome: "failed" })).toBe(false);
    expect(resumed.settle(running, { used: 35, outcome: "cancelled" })).toBe(false);
    expect(resumed.claim(0, 100)).toBeUndefined();
    expect(resumed.checkpoint.sequence).toBe(2);
    expect(resumed.checkpoint.combinations[first.combinationId]).toMatchObject({ balance: 0, visits: 2, cursor: 200 });
    expect(resumed.checkpoint.selections.map(record => record.used)).toEqual([100, 100]);
    expect(scheduler.checkpoint.combinations[first.combinationId]?.cursor).toBe(35);
  });

  it("换目录时旧租约依旧可以结算，恢复后已失效的旧租约归还余额并只领取新目录", () => {
    const scheduler = new PlannerDeterministicBranchScheduler(single);
    const old = scheduler.select()!;
    const original = scheduler.claim(0, 100)!;
    const updated = { ...single, generation: 2, shards: [{ index: 0, dimensions: [tall] }] };
    scheduler.reconfigure(updated);
    const saved = JSON.parse(JSON.stringify(scheduler.checkpoint));
    const resumed = new PlannerDeterministicBranchScheduler({ ...updated, checkpoint: saved });
    expect(resumed.claim(0, 100)).toBeUndefined();
    expect(resumed.checkpoint.combinations[old.combinationId]).toMatchObject({ balance: 100, cursor: 0 });
    const next = resumed.select()!;
    expect(next).toMatchObject({ generation: 2, sequence: 2, dimension: tall });
    expect(resumed.claim(0, 100)?.selection.combinationId).toBe(next.combinationId);

    const continued = scheduler.select()!;
    expect(continued.combinationId).toBe(next.combinationId);
    expect(scheduler.settle(original, { used: 40, outcome: "superseded" })).toBe(true);
    expect(scheduler.settle(original, { used: 40, outcome: "superseded" })).toBe(false);
    expect(scheduler.checkpoint.combinations[old.combinationId]).toMatchObject({ balance: 60, cursor: 40 });
    expect(scheduler.checkpoint.combinations[next.combinationId]).toMatchObject({ balance: 0, cursor: 0 });
  });
});
