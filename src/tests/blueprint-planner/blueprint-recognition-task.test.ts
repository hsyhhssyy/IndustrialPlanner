// @vitest-environment node
import { mkdir, writeFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createRegistryContract } from "@/registry";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createBlueprintPlannerHost } from "@/blueprint-planner/blueprint-planner-host";
import { blueprintRecognitionScene } from "@/blueprint-planner/blueprint-scene";
import { createRecognitionTaskFile, parseRecognitionTaskFile, type BlueprintRecognitionTaskFile } from "@/blueprint-planner/blueprint-recognition-task";
import { parsePlannerTaskFile } from "@/blueprint-planner/task-checkpoint";
import { DEFAULT_BLUEPRINT_OPTIMIZATIONS } from "@/shared/planner-task";
import type { BlueprintPlannerTaskFile } from "@/domain/blueprint-planner";
import { loadBlueprintFromFile } from "../simulation/blueprint-test-helpers";

const fixtures = "src/tests/fixtures/blueprints/blueprint-planner/blueprint-optimization/";
const options = { warehousePortPlacement: "any", solidSupply: "warehouse", fluidSupply: "conduit", warehouseBus: "straight", solidOutput: "auto",
  byproducts: "destroy", plantStartup: "preload", evaluationsPerRound: 10_000, concurrency: 1 } as const;

function setup(records?: Map<string, BlueprintPlannerTaskFile>) {
  const workspace: WorkspaceContract = { state: createWorkspaceState(), registry: createRegistryContract(),
    app: null, audio: null, editor: null, render: null, simulation: null, sync: null, blueprintPlanner: null };
  const simulation = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime", blueprintFactorioDenseTickRate: 2 });
  const host = createBlueprintPlannerHost(workspace, { storage: records ? {
    load: async () => [...records.values()].map(file => structuredClone(file)),
    save: async file => { records.set(file.taskId, structuredClone(file)); }, delete: async id => { records.delete(id); },
  } : null });
  return { workspace, host, dispose: () => { host.dispose(); simulation.dispose(); } };
}

describe("持久蓝图识别任务", () => {
  it("识别后可修改摆放规则并重建种子，首次启动前导入仍可编辑，零提案暂停后保持锁定", async () => {
    const records = new Map<string, BlueprintPlannerTaskFile>(), env = setup(records);
    const blueprint = loadBlueprintFromFile(`${fixtures}plant-cycle.schema7.json`);
    let restored: ReturnType<typeof setup> | null = null;
    try {
      const id = await env.host.actions.createBlueprintTask({ blueprint, boundaries: [], activeActivityIds: [] }, options);
      await vi.waitFor(() => expect(env.host.state.activeTaskId).toBeNull());
      await env.host.actions.identifyBlueprint(id);
      const initial = parsePlannerTaskFile(env.host.queries.exportTask(id), env.workspace.registry);
      expect(initial.progress.planningStarted).toBe(false);
      expect(initial.request.options.blueprintOptimizations).toEqual(DEFAULT_BLUEPRINT_OPTIMIZATIONS);
      const request = initial.request;
      await expect(env.host.actions.updateBlueprintOptions(id, { ...request.options, converterStartup: "manual" })).rejects.toThrow("启动条件");
      const blueprintOptimizations = { ...DEFAULT_BLUEPRINT_OPTIMIZATIONS, reassignPorts: true, rebuildLogistics: true };
      await env.host.actions.updateBlueprintOptions(id, { ...request.options, warehouseBus: "corner", warehousePortPlacement: "continuous", blueprintOptimizations });
      const changed = parsePlannerTaskFile(env.host.queries.exportTask(id), env.workspace.registry);
      expect(changed.request.options).toMatchObject({ warehouseBus: "corner", warehousePortPlacement: "continuous" });
      expect(changed.request.options.blueprintOptimizations).toEqual(blueprintOptimizations);
      expect(changed.checkpoint.blueprintBaseline!.report).toEqual(initial.checkpoint.blueprintBaseline!.report);
      expect(changed.request.blueprintSource).toEqual(request.blueprintSource);
      expect(changed.request.plan).toEqual(request.plan);
      await env.host.actions.updateBlueprintOptions(id, { ...changed.request.options, warehousePortPlacement: "any" });
      expect(env.host.queries.getResult(id)?.metrics.area).toBe(150);
      const imported = await env.host.actions.importTask(env.host.queries.exportTask(id));
      expect(env.host.queries.getTask(imported)?.planningStarted).toBe(false);
      expect(env.host.queries.getLastRequest(imported)?.options.blueprintOptimizations).toEqual(blueprintOptimizations);
      await env.host.actions.updateBlueprintOptions(imported, { ...env.host.queries.getLastRequest(imported)!.options, warehouseBus: "u-shaped" });
      expect(env.host.queries.getLastRequest(imported)?.options.warehouseBus).toBe("u-shaped");
      // 2026-10-23：完整50M结算允许任意正安全整数；非法预算使用0，不能把合法尾额1当成错误。
      expect(() => env.host.actions.continuePlanning(imported, 0, 1, false)).toThrow("尝试次数");
      expect(env.host.queries.getTask(imported)?.planningStarted).toBe(false);
      env.host.actions.continuePlanning(imported, 10_000, 1, false);
      expect(env.host.queries.getTask(imported)?.planningStarted).toBe(true);
      env.host.actions.cancel(imported);
      await env.host.whenSettled();
      await expect(env.host.actions.updateBlueprintOptions(imported, { ...env.host.queries.getLastRequest(imported)!.options,
        blueprintOptimizations: DEFAULT_BLUEPRINT_OPTIMIZATIONS })).rejects.toThrow("首次开始规划");
      expect(env.host.queries.getTask(imported)).toMatchObject({ planningStarted: true, evaluatedProposals: 0 });
      const lockedOptions = env.host.queries.getLastRequest(imported)!.options;
      await expect(env.host.actions.updateBlueprintOptions(imported, { ...lockedOptions, warehouseBus: "straight" })).rejects.toThrow("首次开始规划");
      restored = setup(records);
      await restored.host.whenSettled();
      expect(restored.host.queries.getTask(imported)?.planningStarted).toBe(true);
      const lockedImport = await restored.host.actions.importTask(restored.host.queries.exportTask(imported));
      expect(restored.host.queries.getTask(lockedImport)?.planningStarted).toBe(true);
      await expect(restored.host.actions.updateBlueprintOptions(lockedImport, { ...lockedOptions, warehouseBus: "straight" })).rejects.toThrow("首次开始规划");
    } finally { restored?.dispose(); env.dispose(); }
  }, 60_000);

  it("识别前保存摆放选项，恢复保留配置并拦截非仓库固体入口", async () => {
    const records = new Map<string, BlueprintPlannerTaskFile>(), env = setup(records);
    const blueprint = loadBlueprintFromFile(`${fixtures}unknown-entry.schema7.json`);
    let restored: ReturnType<typeof setup> | null = null;
    try {
      const id = await env.host.actions.createBlueprintTask({ blueprint, boundaries: [], activeActivityIds: [] }, options);
      await vi.waitFor(() => expect(env.host.state.activeTaskId).toBeNull());
      const before = parseRecognitionTaskFile(env.host.queries.exportTask(id), env.workspace.registry);
      await env.host.actions.updateBlueprintBoundaries(id, before.request.input.boundaries.map(boundary =>
        boundary.direction === "input" ? { ...boundary, itemId: "item_iron_ore" } : boundary));
      const input = parseRecognitionTaskFile(env.host.queries.exportTask(id), env.workspace.registry).request.input;
      await expect(env.host.actions.updateBlueprintOptions(id, { ...options, warehousePortPlacement: "full-side", warehouseBus: "corner" })).rejects.toThrow("使用一面");
      await env.host.actions.updateBlueprintOptions(id, { ...options, warehousePortPlacement: "full-side" });
      const saved = parseRecognitionTaskFile(env.host.queries.exportTask(id), env.workspace.registry);
      expect(saved.request.input).toEqual(input);
      expect(saved.request.detectedBoundaries).toEqual(before.request.detectedBoundaries);
      expect(saved.request.options.warehousePortPlacement).toBe("full-side");
      expect(saved.checkpoint.step).toBe("inputs");
      restored = setup(records);
      await vi.waitFor(() => expect(restored!.host.queries.getTask(id)).not.toBeNull());
      expect(restored.host.queries.getLastRequest(id)?.options.warehousePortPlacement).toBe("full-side");
      await expect(restored.host.actions.identifyBlueprint(id)).rejects.toThrow("仓库取货口");
      await restored.host.actions.updateBlueprintOptions(id, { ...options, warehousePortPlacement: "continuous" });
      expect(restored.host.queries.getLastRequest(id)?.options.warehousePortPlacement).toBe("continuous");
      await expect(restored.host.actions.updateBlueprintOptions("missing", options)).rejects.toThrow("不存在");
    } finally { restored?.dispose(); env.dispose(); }
  });

  it("边界检查运行中即可导出，输入配置、未知出口和原图可导入并继续识别", async () => {
    const env = setup(), blueprint = loadBlueprintFromFile(`${fixtures}unknown-entry.schema7.json`);
    const original = JSON.stringify(blueprint);
    try {
      const id = await env.host.actions.createBlueprintTask({ blueprint, boundaries: [], activeActivityIds: [] }, options);
      const early = parseRecognitionTaskFile(env.host.queries.exportTask(id), env.workspace.registry);
      expect(early.request.input.blueprint).toEqual(blueprint);
      expect(env.host.queries.listTasks()).toHaveLength(1);
      await vi.waitFor(() => expect(env.host.state.activeTaskId).toBeNull());
      const pending = parseRecognitionTaskFile(env.host.queries.exportTask(id), env.workspace.registry);
      expect(pending.request.input.boundaries.every(boundary => boundary.itemId === null)).toBe(true);
      await env.host.actions.updateBlueprintBoundaries(id, pending.request.input.boundaries.map(boundary =>
        boundary.direction === "input" ? { ...boundary, itemId: "item_iron_ore" } : boundary));
      const file = JSON.parse(JSON.stringify(env.host.queries.exportTask(id))) as BlueprintRecognitionTaskFile;
      expect(file.request.input.boundaries.find(boundary => boundary.direction === "output")?.itemId).toBeNull();
      const imported = await env.host.actions.importTask(file);
      expect(imported).not.toBe(id);
      expect(env.host.state.activeTaskId).toBeNull();
      expect(env.host.queries.getLastRequest(imported)).toEqual(file.request);
      // 用户只配置输入；直接穿过的物品必须被自动发现，并以零净产出拒绝优化。
      await expect(env.host.actions.identifyBlueprint(imported)).rejects.toThrow("净产出");
      const discovered = parseRecognitionTaskFile(env.host.queries.exportTask(imported), env.workspace.registry);
      expect(discovered.request.input.boundaries.find(boundary => boundary.direction === "output")?.itemId).toBe("item_iron_ore");
      expect(discovered.checkpoint.step).toBe("verification");
      expect(env.host.queries.getTask(imported)?.status).toBe("failed");
      const discovery = blueprintRecognitionScene(env.workspace.registry, discovered.request.input, blueprint, 30, true);
      expect(discovery).toMatchObject({ warmupSeconds: 360, observationSeconds: 30,
        engine: { kind: "factorio-dense", ticksPerSecond: 2 } });
      expect(JSON.stringify(blueprint)).toBe(original);
    } finally { env.dispose(); }
  });

  it("刷新恢复部分识别任务，失败和取消仍可下载", async () => {
    const records = new Map<string, BlueprintPlannerTaskFile>(), env = setup(records);
    const blueprint = loadBlueprintFromFile(`${fixtures}unknown-entry.schema7.json`);
    let restored: ReturnType<typeof setup> | null = null;
    let initialDisposed = false;
    try {
      const id = await env.host.actions.createBlueprintTask({ blueprint, boundaries: [], activeActivityIds: [] }, options);
      await vi.waitFor(() => expect(env.host.state.activeTaskId).toBeNull());
      const pending = parseRecognitionTaskFile(env.host.queries.exportTask(id), env.workspace.registry);
      await env.host.actions.updateBlueprintBoundaries(id, pending.request.input.boundaries.map(boundary =>
        boundary.direction === "input" ? { ...boundary, itemId: "item_iron_ore" } : boundary));
      env.dispose(); initialDisposed = true;
      restored = setup(records);
      await vi.waitFor(() => expect(restored!.host.queries.getTask(id)).not.toBeNull());
      const saved = parseRecognitionTaskFile(restored.host.queries.exportTask(id), restored.workspace.registry);
      expect(saved.request.input.blueprint).toEqual(blueprint);
      expect(saved.request.input.boundaries.find(boundary => boundary.direction === "input")?.itemId).toBe("item_iron_ore");
      const cancel = new AbortController(); cancel.abort();
      await expect(restored.host.actions.identifyBlueprint(id, cancel.signal)).rejects.toThrow();
      expect(restored.host.queries.getTask(id)?.status).toBe("cancelled");
      expect(parseRecognitionTaskFile(restored.host.queries.exportTask(id), restored.workspace.registry).checkpoint.step).toBe("inputs");
    } finally { restored?.dispose(); if (!initialDisposed) env.dispose(); }
  });

  it("识别成功沿用任务身份进入优化，固定边界及首次启动后的配置不可覆盖", async () => {
    const env = setup(), blueprint = loadBlueprintFromFile(`${fixtures}plant-cycle.schema7.json`);
    try {
      const id = await env.host.actions.createBlueprintTask({ blueprint, boundaries: [], activeActivityIds: [] }, options);
      await vi.waitFor(() => expect(env.host.state.activeTaskId).toBeNull());
      const request = parseRecognitionTaskFile(env.host.queries.exportTask(id), env.workspace.registry).request;
      await expect(env.host.actions.updateBlueprintBoundaries(id, request.input.boundaries.map(boundary =>
        ({ ...boundary, itemId: "item_iron_ore" })))).rejects.toThrow("固定");
      await env.host.actions.identifyBlueprint(id);
      env.host.actions.continuePlanning(id, 10_000, 1, false);
      env.host.actions.cancel(id);
      await env.host.whenSettled();
      await expect(env.host.actions.updateBlueprintOptions(id, env.host.queries.getLastRequest(id)!.options)).rejects.toThrow("首次开始规划");
      expect(env.host.queries.listTasks().map(task => task.taskId)).toEqual([id]);
      expect(env.host.queries.getResult(id)?.measuredOutputs).toEqual([{ itemId: "item_plant_moss_3", perMinute: 30 }]);
      const file = parsePlannerTaskFile(env.host.queries.exportTask(id), env.workspace.registry);
      expect(file.request.blueprintSource?.blueprint).toEqual(blueprint);
      const result = env.host.queries.getResult(id)!;
      expect(result.warmupSeconds).toBe(360);
      expect(file.checkpoint.blueprintBaseline!.candidate.execution).toMatchObject({
        warmupSeconds: 360, observationSeconds: 600, engine: { kind: "factorio-dense", ticksPerSecond: 2 },
      });
      const directory = `.temp/eda/success/blueprint-recognition-${Date.now()}`;
      await mkdir(directory, { recursive: true });
      await Promise.all([writeFile(`${directory}/input.json`, JSON.stringify(file.request)),
        writeFile(`${directory}/blueprint.json`, JSON.stringify(result.blueprint)),
        writeFile(`${directory}/report.json`, JSON.stringify({ result, checkpoint: file.checkpoint }))]);
    } finally { env.dispose(); }
  });
});


it("原图识别和更新入口明确拒绝生产规划专属精确底边，不继承或静默忽略", async () => {
  const env = setup();
  const blueprint = loadBlueprintFromFile(`${fixtures}plant-cycle.schema7.json`);
  const input = { blueprint, boundaries: [], activeActivityIds: [] };
  const exact = { ...options, dimensionLimits: { exactBaseLength: 24 } };
  try {
    expect(() => createRecognitionTaskFile(env.workspace.registry, "exact-unsupported", input, exact)).toThrow("原图优化暂不支持精确底边长度");
    await expect(env.host.actions.createBlueprintTask(input, exact)).rejects.toThrow("原图优化暂不支持精确底边长度");
    const ordinary = createRecognitionTaskFile(env.workspace.registry, "ordinary-recognition", input, options);
    const imported = { ...ordinary, request: { ...ordinary.request, options: exact } };
    expect(() => parseRecognitionTaskFile(imported, env.workspace.registry)).toThrow("原图优化暂不支持精确底边长度");
    await expect(env.host.actions.updateBlueprintOptions(ordinary.taskId, exact)).rejects.toThrow("原图优化暂不支持精确底边长度");
    expect(env.host.queries.listTasks()).toHaveLength(0);
  } finally { env.dispose(); }
});
