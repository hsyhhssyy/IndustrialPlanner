import { reactorProductionIndexForLayout } from "./reactor-production";
import { createManualProductionNetwork } from "./manual-layout";
import { hasPlannerAxisConstraints, matchesPlannerDimensionConstraint, resolvePlannerDimensionConstraint } from "@/shared/planner-dimension-limits";
import { normalizePlannerTaskEngineKinds } from "@/shared/planner-task-memory";
import { normalizePlannerProductionDimensionOptions } from "@/shared/planner-production-dimensions";
import { BLUEPRINT_SCHEMA_VERSION, type BlueprintDocument } from "@/domain/document/blueprint-document";
import type { SimulationBlueprintRunReport, SimulationBlueprintRunRequest } from "@/domain/simulation";
import { normalizeBlueprintDocument } from "@/shared/blueprints/blueprint-document-codec";
import { hasPlannerStarted, isBlueprintRecognitionRequest, normalizePlannerTaskTitle } from "@/shared/planner-task";
import { emptyPlannerCheckpoint, parsePlannerTaskFile, validateTaskRequest, type PlannerCheckpoint } from "./task-checkpoint";
import { PLANNER_ALGORITHM_VERSION } from "./search-policy";
import { migratePlannerFailureSummary } from "./failure-summary";
import { assertBlueprintPreserved } from "./blueprint-constraints";
import { withBlueprintConverterStartup } from "./blueprint-startup";
import { assertBlueprintRecognition, assertBlueprintSteadyState } from "./blueprint-analysis";
import { blueprintRecognitionScene } from "./blueprint-scene";
import { identifyBlueprintNetwork, reconstructVerifiedPlannerSeed } from "./blueprint-network";
import { assertPlannerWarehousePorts, assertPlannerCandidateBounds, meetsOperatingLimits, meetsProductionTargets, meetsReactorProduction, hasReactorProductionCompletionEvidence, plannerOutputPerMinute, reactorProductionObservationSeconds } from "./verification";
import type { BlueprintPlannerRequest, BlueprintPlannerTaskFile } from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { GridRotation } from "@/domain/shared/grid";
import type { WorldEntity } from "@/domain/document/world-document";
import { rotateLocalGridRect } from "@/shared/geometry/grid";
import { rotateGridEdge } from "@/shared/geometry/port";
import { resolveEntityGridRect } from "@/shared/geometry/power-range";
import { PlannerBoundary } from "./boundary";
import type { PlannerCandidate } from "./candidate";
import type { PlannerNetwork } from "./model";
import { restorePlannerOutputRequest } from "./output-policy";
import { createPlainNode } from "./placement";
import { boundedPlannerScore, measurePlannerQuality } from "./quality";
import { capturePlannerSeed, plannerRequestKey, restorePlannerSeed, type PlannerSearchSeed } from "./search-seed";
import { stashSubmissionProbe } from "./stash-submission";
import { manualPreparationKey } from "./manual-constraints";
import { manualBoundarySides, manualBusEdge } from "@/shared/planner-manual-devices";

const isBus = (definitionId: string) => definitionId === "log_hongs_bus" || definitionId === "log_hongs_bus_source";

/** 只移除盒外设施并整体平移，不替旧布局移动口位；不满足新边界的布局不能作为最优解。 */
// AI-CORRECTION 2026-10-11：同时移除旧排空夹具、补齐自动规划遗漏的提交默认配置，再采集真实提交配方运行证据；不覆盖显式配置。
// AI-CORRECTION 2026-11-21：全自动且两轴不限的历史成品允许整体转到固定南侧；有尺寸约束的成品按原外框验收。
export function migratePlannerCandidate(registry: RegistryContract, request: BlueprintPlannerRequest,
  original: PlannerCandidate, rotation: GridRotation = 0): PlannerCandidate | null {
  let candidate = structuredClone(original);
  const blueprint = candidate.execution.blueprint;
  if (rotation !== 0) {
    // 仅供没有尺寸约束及人工摆放的跨版成品对齐。夹具和接线随整组旋转，随后重新仿真。
    const frame = { width: candidate.metrics.width, height: candidate.metrics.height };
    const rotateEntity = (entity: WorldEntity) => {
      const definition = registry.queries.findEntityDefinition(entity.definitionId)!;
      const { x, y } = rotateLocalGridRect(resolveEntityGridRect({ entity, definition }), frame, rotation);
      return { ...entity, position: { x, y }, rotation: ((entity.rotation + rotation) % 360) as GridRotation };
    };
    const posed = blueprint.entityOrder.map(id => rotateEntity(blueprint.entities[id]!));
    const anchors = new Map(blueprint.entityOrder.map((id, index) => {
      const { x, y } = blueprint.entities[id]!.position;
      return [`${x},${y}`, posed[index]!.position];
    }));
    if (candidate.connections.some(({ position }) => !anchors.has(`${position.x},${position.y}`))) return null;
    blueprint.entities = Object.fromEntries(posed.map(entity => [entity.id, entity]));
    candidate = { ...candidate, connections: candidate.connections.map(connection => ({ ...connection,
      position: anchors.get(`${connection.position.x},${connection.position.y}`)!,
      edge: rotateGridEdge(connection.edge, rotation) })),
      execution: { ...candidate.execution, scene: { ...candidate.execution.scene,
        externalEntities: (candidate.execution.scene?.externalEntities ?? []).map(rotateEntity) } } };
  }
  const entities = blueprint.entityOrder.map(id => blueprint.entities[id]!).filter(entity => !isBus(entity.definitionId));
  if (!entities.length) return null;
  // 旧自动规划漏写放置默认配置；只补缺省字段，不覆盖显式关闭提交的配置，也不改用户原图。
  if (!request.blueprintSource) for (const entity of entities.filter(entity => entity.definitionId === "storager_1")) {
    if (entity.config.channelRecipes !== undefined) continue;
    entity.config.channelRecipes = structuredClone(registry.queries.findEntityDefinition(entity.definitionId)!.placementDefaults?.config?.channelRecipes);
    const node = candidate.seed?.network.nodes.find(node => node.entity.id === entity.id);
    if (node) node.entity.config.channelRecipes = structuredClone(entity.config.channelRecipes);
  }
  const rectangles = entities.map(entity => resolveEntityGridRect({ entity,
    definition: registry.queries.findEntityDefinition(entity.definitionId)! }));
  const limits = resolvePlannerDimensionConstraint(registry, request);
  const preserveEnvelope = !request.blueprintSource && hasPlannerAxisConstraints(limits);
  const origin = preserveEnvelope ? candidate.outlineOrigin ?? { x: 0, y: 0 } : { x: Math.min(...rectangles.map(rect => rect.x)), y: Math.min(...rectangles.map(rect => rect.y)) };
  const width = preserveEnvelope ? candidate.metrics.width : Math.max(...rectangles.map(rect => rect.x + rect.width)) - origin.x;
  const height = preserveEnvelope ? candidate.metrics.height : Math.max(...rectangles.map(rect => rect.y + rect.height)) - origin.y;
  const area = width * height;
  if (![origin.x, origin.y, width, height, area].every(Number.isSafeInteger) || width <= 0 || height <= 0) return null;
  if (preserveEnvelope && (!matchesPlannerDimensionConstraint(limits, width, height, 2)
    || rectangles.some(rect => rect.x < origin.x || rect.y < origin.y || rect.x + rect.width > origin.x + width
      || rect.y + rect.height > origin.y + height))) return null;
  const translate = (point: { x: number; y: number }) => ({ x: point.x - origin.x, y: point.y - origin.y });
  for (const entity of entities) entity.position = translate(entity.position);
  blueprint.entities = Object.fromEntries(entities.map(entity => [entity.id, entity]));
  blueprint.entityOrder = entities.map(entity => entity.id);
  blueprint.initialGridPoint = { x: 0, y: 0 };
  const connections = candidate.connections.map(connection => ({ ...connection, position: translate(connection.position) }));
  // 边界检查直接使用交付实体，避免缺失或过期种子掩盖仓库口和外接入口。
  const network: PlannerNetwork = { request, ...(request.blueprintSource ? {} : { baseSide: 2 }), slotLinks: blueprint.slotLinks, initialSlots: [], preferredGasCount: 0,
    nodes: entities.map(entity => ({ ...createPlainNode(registry, entity.definitionId, entity.id, "logistics"), entity,
      external: connections.some(connection => connection.direction === "input"
        && connection.position.x === entity.position.x && connection.position.y === entity.position.y) })) };
  const boundary = new PlannerBoundary(registry, network, { width, height, baseSide: network.baseSide });
  const resolved = boundary.resolve(network.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation })));
  if (resolved.violations !== 0 || resolved.busMask === null) return null;
  const fixtures = boundary.fixtures(resolved.busMask);
  const externalEntities = (candidate.execution.scene?.externalEntities ?? []).filter(entity => !isBus(entity.definitionId)
    && !entity.id.startsWith("__eda_fixture_") && !entity.id.startsWith("eda-validation-drain-") && !entity.id.startsWith("eda-validation-sink-"))
    .map(entity => ({ ...entity, position: translate(entity.position) }));
  let seed: PlannerCandidate["seed"];
  let quality = measurePlannerQuality(registry, network, entities, [], area, width, height);
  if (candidate.seed) {
    const old = candidate.seed;
    const seedOptions = { ...old.network.request.options,
      warehouseBus: (old.network.request.options.warehouseBus as string) === "free" ? "corner" as const : old.network.request.options.warehouseBus };
    const seedRequest = restorePlannerOutputRequest(request, seedOptions);
    const keyedRequest = JSON.parse(old.requestKey) as BlueprintPlannerRequest;
    if ((keyedRequest.options.warehouseBus as string) === "free") Object.assign(keyedRequest.options, { warehouseBus: "corner" });
    if (plannerRequestKey(keyedRequest) !== plannerRequestKey(seedRequest)) throw new Error("旧最优布局的种子与输入配置不一致。");
    const nodes = old.network.nodes.filter(node => !isBus(node.entity.definitionId));
    for (const node of nodes) {
      const entity = blueprint.entities[node.entity.id];
      const position = translate(node.entity.position);
      if (!entity || entity.definitionId !== node.entity.definitionId || entity.rotation !== node.entity.rotation
        || entity.position.x !== position.x || entity.position.y !== position.y) throw new Error("旧最优布局的种子与蓝图不一致。");
    }
    const restored = restorePlannerSeed(registry, seedRequest, { ...old, requestKey: plannerRequestKey(seedRequest),
      network: { ...old.network, request: { ...old.network.request, options: seedOptions }, nodes } });
    seed = capturePlannerSeed(seedRequest, restored.network, restored.wires, old.routes, width, height, origin);
    const current = restorePlannerSeed(registry, seedRequest, seed);
    quality = measurePlannerQuality(registry, current.network, entities, seed.routes, area, width, height);
  } else if (candidate.search.quality) {
    // 早期结果可能没有续搜种子：保留已验证的物流成本，只重算几何项，后续从新布局搜索。
    // AI-CORRECTION 2026-11-07：统一恢复入口在重新验收后从成品重建当前种子，再落盘并启动续搜。
    const previous = candidate.search.quality;
    const aspect = (w: number, h: number) => (Math.max(w / h, h / w) - 1) ** 2;
    quality = { ...previous, occupiedCells: quality.occupiedCells, utilization: quality.utilization,
      adjacencyPairs: quality.adjacencyPairs, secondary: previous.secondary
        - aspect(candidate.metrics.width, candidate.metrics.height) + aspect(width, height)
        + (previous.adjacencyPairs - quality.adjacencyPairs) * 0.2 };
  }
  const sides = ["上", "右", "下", "左"].filter((_, side) => resolved.busMask! & (1 << side));
  blueprint.description = `${blueprint.description ?? ""}\n按当前规则重算：${width} × ${height}；存取线${sides.length ? `请在包围盒外${sides.join("、")}侧自行放置` : "无需接入"}。`;
  return { ...candidate, outlineOrigin: { x: 0, y: 0 }, seed, connections, search: { ...candidate.search, quality,
    outline: { ...candidate.search.outline, width, height, ...(request.blueprintSource ? {} : { baseSide: 2 }) } },
    metrics: { ...candidate.metrics, width, height, area, entityCount: entities.length, score: boundedPlannerScore(area, quality.secondary) },
    execution: { ...candidate.execution, blueprint, collectAnalysis: true,
      probes: [...candidate.execution.probes.filter(probe => !probe.id.startsWith("stash-submit:")),
        ...entities.filter(entity => entity.definitionId === "storager_1").map(entity => {
          const input = candidate.seed?.network.nodes.find(node => node.entity.id === entity.id)?.inputs[0];
          const itemId = input?.itemId ?? candidate.execution.probes.find(probe => probe.direction === "input" && probe.entityIds.includes(entity.id))?.itemId;
          if (!itemId) throw new Error("旧协议储存箱缺少物品证据，无法重新验收。");
          return stashSubmissionProbe(entity.id, itemId);
        })], scene: { ...candidate.execution.scene, externalEntities: [...externalEntities, ...fixtures] } } };
}

/** 内嵌蓝图有自己的版本；空升级不重置算法状态，也不执行旧算法的几何转换。 */
// 订正 2026-10-11：同步补齐旧任务的任意摆放选项与尺寸算法版本，不改变旧任务的几何规则。
// AI-CORRECTION 2026-10-15：不改算法版本；旧缓存原样携带到用户继续时统一丢弃，不解析其结构。
export function migrateTaskBlueprintSchemas(value: BlueprintPlannerTaskFile): BlueprintPlannerTaskFile {
  const file: { -readonly [K in keyof BlueprintPlannerTaskFile]: BlueprintPlannerTaskFile[K] } = normalizePlannerTaskEngineKinds(structuredClone(value));
  // 2026-11-07：早期导出用 null 表示未命名；格式校验之前统一归一为缺省标题。
  file.title = normalizePlannerTaskTitle(file.title ?? undefined);
  const options = (value: BlueprintPlannerRequest["options"]) => value.warehousePortPlacement === undefined
    ? { ...value, warehousePortPlacement: "any" as const } : value;
  file.request = { ...file.request, options: options(file.request.options) };
  // AI-REMOVED 2026-10-15:
  // Reason: 算法版本不同统一丢弃搜索缓存，不逐版本伪装为另一版本。
  // Trigger: 用户要求任何算法更新都从最优面积重新调度。
  // Evidence: 旧种子和分片结构无需被新算法理解。
  // Replacement: 下方版本不同的成果提取。
  // Risk: 未形成成果的进展丢弃；Human Review: Required。
  // Original code:
  // if (["dimension-shards-1", "warehouse-port-shards-1"].includes(file.algorithmVersion)) file.algorithmVersion = "seeded-strategies-1";
  const upgrade = (blueprint: BlueprintDocument): BlueprintDocument => {
    if (blueprint.schemaVersion === BLUEPRINT_SCHEMA_VERSION) return blueprint;
    const next = normalizeBlueprintDocument(blueprint);
    if (next === null) throw new Error("计算任务中的蓝图版本无法升级，原始任务已保留。");
    return next;
  };
  if (isBlueprintRecognitionRequest(file.request)) {
    file.request = { ...file.request, input: { ...file.request.input, blueprint: upgrade(file.request.input.blueprint) } };
    return file;
  }
  // AI-REMOVED 2026-11-19:
  // Reason: 请求迁移还需补齐人工布局新增约束，不能让旧草稿直接进入当前 UI。
  // Trigger: 重新打开旧任务后读取 boundary.assignments 白屏。
  // Evidence: 当前 live v1.6.1.2 与缺失人工朝向、边关联的已保存草稿核验。
  // Replacement: 下方 upgradeRequest，复用启动和导入的集中迁移入口。
  // Risk: Low；只补缺省值，不覆盖显式值。Human Review: Required
  // Original code:
  // const upgradeRequest = (request: BlueprintPlannerRequest): BlueprintPlannerRequest => ({ ...request, options: options(request.options),
  //   ...(request.blueprintSource ? { blueprintSource: { ...request.blueprintSource, blueprint: upgrade(request.blueprintSource.blueprint) } } : {}) });
  const hadProductionLegacyDimensions = !file.request.blueprintSource
    && normalizePlannerProductionDimensionOptions(file.request.options) !== file.request.options;
  const upgradeRequest = (request: BlueprintPlannerRequest): BlueprintPlannerRequest => {
    const manual = request.manualLayout;
    const boundary = manual?.boundary;
    // 仅升级可识别的历史边界对象；显式损坏值由校验层报告，迁移不能改写或提前崩溃。
    const canUpgradeBoundary = boundary !== null && typeof boundary === "object" && !Array.isArray(boundary)
      && (boundary.rotation === null || [0, 90, 180, 270].includes(boundary.rotation))
      && Array.isArray(boundary.assignments);
    const upgraded: BlueprintPlannerRequest = { ...request, options: options(request.blueprintSource ? request.options : normalizePlannerProductionDimensionOptions(request.options)),
      ...(request.blueprintSource ? { blueprintSource: { ...request.blueprintSource, blueprint: upgrade(request.blueprintSource.blueprint) } } : {}),
      ...(manual ? { manualLayout: { ...manual,
        // 旧人工布局不允许整体旋转；保留该约束，不用新任务的 free 默认值放宽原意图。
        orientation: manual.orientation === undefined ? "fixed" : manual.orientation,
        // AI-REMOVED 2026-11-20:
        // Reason: 显式null或非法类型不能读取position，也不能伪装成合法对象。Trigger: 损坏草稿丢失计划与尺寸预览。
        // Evidence: boundary:null在导入迁移抛TypeError，Host进入retainBlocked。Replacement: 下方结构守卫。
        // Risk: Low；非法原文交由既有校验与UI展示。Human Review: Required。
        // Original code:
        // boundary: manual.boundary === undefined ? { rotation: null, position: null, assignments: [] }
        //   : { ...manual.boundary, position: manual.boundary.position === undefined ? null : manual.boundary.position },
        boundary: boundary === undefined ? { rotation: null, position: null, assignments: [] }
          : canUpgradeBoundary ? { ...boundary, position: boundary.position === undefined ? null : boundary.position } : boundary,
      } } : {}),
    };
    if (manual && (manual.orientation === undefined || manual.boundary === undefined)
      && (manual.boundary === undefined || canUpgradeBoundary)) {
      const key = manualPreparationKey(upgraded);
      // 只更新与旧输入严格一致的五段指纹；空快照或已失效准备仍须正常重新准备。
      if (manual.preparation.sourceKey === JSON.stringify((JSON.parse(key) as unknown[]).slice(0, 5))) {
        return { ...upgraded, manualLayout: { ...upgraded.manualLayout!, preparation: { ...manual.preparation, sourceKey: key } } };
      }
    }
    return upgraded;
  };
  // 指纹保存原始请求，network.request 可能已被归一化；分别升级，不能用网络请求重建指纹。
  const upgradeKey = (key: string): string => {
    const request = JSON.parse(key) as BlueprintPlannerRequest;
    const upgraded = upgradeRequest(request);
    return upgraded === request ? key : plannerRequestKey(upgraded);
  };
  file.request = upgradeRequest(file.request);
  // AI-REMOVED 2026-10-15:
  // Reason: Schema 转换先于任务恢复，过早删除缓存会破坏损坏任务的原文保护。
  // Trigger: task-checkpoint 的损坏历史导出回归失败。
  // Evidence: 未完成恢复即丢失 attempt、portfolio 等原始字段。
  // Replacement: restorePlannerTaskFile 原子重置；此处旧缓存不解析、不迁移。
  // Risk: 用户继续前仍保存旧缓存；Human Review: Required
  // Original code:
  //   if (file.algorithmVersion !== PLANNER_ALGORITHM_VERSION) {
  //     // 只读取成果的公开场景和验收约束；旧 seed、portfolio、parallel 的形状完全不参与转换。
  //     const previous = file.checkpoint as PlannerCheckpoint | undefined;
  //     const original = previous?.best?.candidate;
  //     const best = original ? { report: previous!.best!.report, candidate: {
  //       outlineOrigin: original.outlineOrigin,
  //       execution: { ...original.execution, blueprint: upgrade(original.execution.blueprint) },
  //       metrics: original.metrics, connections: original.connections, supplyAudit: original.supplyAudit,
  //       search: { seed: 0, evaluationLimit: 0, evaluations: 0, acceptedMoves: 0, routingAttempts: 0,
  //         initialWireLength: 0, finalWireLength: 0, outline: { width: original.metrics.width, height: original.metrics.height } },
  //     } satisfies PlannerCandidate } : null;
  //     file.checkpoint = { best, savedBlueprintId: previous?.savedBlueprintId ?? null };
  //     return file;
  //   }
  if (file.algorithmVersion !== PLANNER_ALGORITHM_VERSION) {
    const point = file.checkpoint as PlannerCheckpoint | undefined;
    const best = point?.best;
    if (best) file.checkpoint = { ...point, best: { ...best, candidate: { ...best.candidate,
      execution: { ...best.candidate.execution, blueprint: upgrade(best.candidate.execution.blueprint) } } } };
    return file;
  }
  const seed = (value: PlannerSearchSeed): PlannerSearchSeed => {
    const request = upgradeRequest(value.network.request);
    return { ...value, network: { ...value.network, request }, requestKey: upgradeKey(value.requestKey) };
  };
  const candidate = (value: PlannerCandidate | null | undefined): PlannerCandidate | null => value == null ? null : ({
    ...value, execution: { ...value.execution, blueprint: upgrade(value.execution.blueprint) },
    seed: value.seed ? seed(value.seed) : value.seed,
  });
  const point = file.checkpoint as PlannerCheckpoint;
  if (!point) return file;
  if (hadProductionLegacyDimensions && point.parallel) {
    // 去掉旧硬约束只使可行域扩大；成果、累计统计及未消费预算保持，旧框与其进行中状态重建。
    // AI-CORRECTION 2026-11-29：派生账本、离线分支起点和待验收引用依赖同一旧目录，须在迁移可复用种子前一起失效。
    const parallel = point.parallel;
    delete parallel.dimensionSchedule;
    delete parallel.branchFork;
    delete point.branches;
    delete point.branchOrigins;
    delete point.branchVersions;
    for (const shard of parallel.shards) {
      delete shard.dimensions;
      delete shard.dimensionCursor;
      delete shard.unitStates;
      delete shard.strategyStates;
      delete shard.pendingBranch;
      shard.pendingCandidate = null;
    }
    point.pendingCandidate = null;
  }
  const pools = (portfolio: PlannerCheckpoint["portfolio"] | undefined) => portfolio === undefined ? portfolio : ({
    ...portfolio, pools: portfolio.pools.map(pool => {
      if (pool.entries.some(entry => entry.seed.requestKey !== pool.key)) throw new Error("检查点与当前生产方案不匹配。");
      return { ...pool, key: upgradeKey(pool.key), entries: pool.entries.map(entry => ({ ...entry, seed: seed(entry.seed) })) };
    }),
  });
  file.checkpoint = { ...point,
    ...(point.blueprintBaseline ? { blueprintBaseline: { ...point.blueprintBaseline, candidate: candidate(point.blueprintBaseline.candidate)! } } : {}),
    best: point.best ? { ...point.best, candidate: candidate(point.best.candidate)! } : point.best,
    pendingCandidate: candidate(point.pendingCandidate),
    result: point.result ? { ...point.result, blueprint: upgrade(point.result.blueprint) } : point.result,
    portfolio: pools(point.portfolio),
    ...(point.branches ? { branches: { ...point.branches, combinations: Object.fromEntries(
      Object.entries(point.branches.combinations).map(([id, progress]) =>
        [id, progress.seed ? { ...progress, seed: seed(progress.seed) } : progress])),
    } } : {}),
    ...(point.parallel ? { parallel: { ...point.parallel, requestKey: upgradeKey(point.parallel.requestKey),
      shards: point.parallel.shards.map(shard => ({ ...shard, portfolio: pools(shard.portfolio), pendingCandidate: candidate(shard.pendingCandidate) })) } } : {}),
  };
  // AI-REMOVED 2026-11-29:
  // Reason: 重建旧尺寸目录时，其派生账本不能在此前执行种子转换或保留到下一轮。
  // Trigger: 归一化历史生产尺寸后恢复确定性分支。
  // Evidence: 真实旧尺寸恢复因只清空 dimensionSchedule 报告“分支账本与当前目标目录不一致”。
  // Replacement: 以上在升级种子前同时释放旧目录和派生引用，保留已验收成果与实际计数。
  // Risk: 无法按旧目录继续未验收候选。Human Review: Required。
  // Original code:
  // const upgradedPoint = file.checkpoint as PlannerCheckpoint;
  // if (hadProductionLegacyDimensions && upgradedPoint?.parallel) {
  //   const parallel = upgradedPoint.parallel;
  //   delete parallel.dimensionSchedule;
  //   for (const shard of parallel.shards) {
  //     delete shard.dimensions;
  //     delete shard.dimensionCursor;
  //     delete shard.unitStates;
  //     shard.pendingCandidate = null;
  //   }
  //   upgradedPoint.pendingCandidate = null;
  // }
  return file;
}

/** 算法版本不同只恢复任务事实和成果；任何旧版计算缓存都不能影响新调度。 */
export async function restorePlannerTaskFile(value: BlueprintPlannerTaskFile, registry: RegistryContract,
  verify?: (execution: SimulationBlueprintRunRequest) => Promise<SimulationBlueprintRunReport>,
): Promise<BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint }> {
  if (value?.formatVersion !== 1 || typeof value.algorithmVersion !== "string" || !value.algorithmVersion) {
    throw new Error("任务格式或算法版本无效。");
  }
  const changed = value.algorithmVersion !== PLANNER_ALGORITHM_VERSION;
  // 先从旧任务提取稳定成果，完全不读取旧计算缓存；仅在整次恢复成功后持久化新检查点。
  // AI-CORRECTION 2026-11-29：兼容版本的已验收种子是交付约束的证据，搜索账本不随成果继承。
  const previous = changed ? value.checkpoint as PlannerCheckpoint | undefined : undefined;
  const hasV39Checkpoint = value.algorithmVersion === "hierarchical-module-routing-39-deterministic-branches";
  const hasV40Checkpoint = value.algorithmVersion === "hierarchical-module-routing-40-unified-placement";
  const hasV41Checkpoint = value.algorithmVersion === "hierarchical-module-routing-41-port-reassignment";
  const hasV42Checkpoint = value.algorithmVersion === "hierarchical-module-routing-42-outline-placement";
  const hasV43Checkpoint = value.algorithmVersion === "hierarchical-module-routing-43-reactor-production";
  // Original code: const hasCompatibleDelivery = hasV39Checkpoint || hasV40Checkpoint || hasV41Checkpoint || hasV42Checkpoint;
  const hasCompatibleDelivery = hasV39Checkpoint || hasV40Checkpoint || hasV41Checkpoint || hasV42Checkpoint || hasV43Checkpoint;
  const original = previous?.best?.candidate;
  const retained = original ? { report: previous!.best!.report, candidate: hasCompatibleDelivery ? original : {
    outlineOrigin: original.outlineOrigin, execution: original.execution,
    metrics: original.metrics, connections: original.connections, supplyAudit: original.supplyAudit,
    search: { seed: 0, evaluationLimit: 0, evaluations: 0, acceptedMoves: 0, routingAttempts: 0,
      initialWireLength: 0, finalWireLength: 0, outline: { width: original.metrics.width, height: original.metrics.height } },
  } satisfies PlannerCandidate } : null;
  const normalized = migrateTaskBlueprintSchemas(changed
    ? { ...value, checkpoint: { best: retained, savedBlueprintId: previous?.savedBlueprintId ?? null } } : value);
  if (!changed) {
    const point = normalized.checkpoint as PlannerCheckpoint | undefined;
    const previousBest = point?.best;
    if (point && previousBest && !hasReactorProductionCompletionEvidence(previousBest.candidate, previousBest.report)) {
      if (!verify) throw new Error("反应池成果需要重新仿真核对通道完工，请通过规划器恢复。");
      const candidate = previousBest.candidate;
      assertPlannerCandidateBounds(registry, candidate);
      const execution = { ...candidate.execution, collectAnalysis: true,
        observationSeconds: reactorProductionObservationSeconds(candidate.seed!.network.nodes) };
      const report = await verify(execution);
      if (report.status !== "completed") throw new Error("反应池通道完工验收未完成，原始任务已保留。");
      point.best = { candidate: { ...candidate, execution }, report };
    }
    const file = parsePlannerTaskFile(normalized, registry);
    if (!file.request.blueprintSource || !verify) return file;
    const source = file.request.blueprintSource;
    const scene = blueprintRecognitionScene(registry, source);
    const analysis = file.checkpoint.blueprintBaseline!.report.analysis;
    const execution = analysis ? withBlueprintConverterStartup(registry, source, file.request.options, analysis, scene) : scene;
    const report = await verify(execution);
    const baseline = identifyBlueprintNetwork(registry, source, file.request.options, execution, report);
    const seedContents = (candidate: PlannerCandidate) => JSON.stringify({ ...candidate.seed,
      network: { ...candidate.seed!.network, request: null } });
    if (JSON.stringify(baseline.request.plan) !== JSON.stringify(file.request.plan)
      || seedContents(baseline.candidate) !== seedContents(file.checkpoint.blueprintBaseline!.candidate)) {
      throw new Error("原图识别基线与任务不一致，请重新识别蓝图。");
    }
    const best = file.checkpoint.best;
    if (best && JSON.stringify(best.candidate.execution.blueprint) !== JSON.stringify(execution.blueprint)) {
      const base = blueprintRecognitionScene(registry, source, best.candidate.execution.blueprint);
      const request = { ...base, probes: best.candidate.execution.probes, warmupSeconds: best.candidate.execution.warmupSeconds,
        scene: { ...base.scene, scheduledSlots: best.candidate.execution.scene.scheduledSlots } };
      const measured = await verify(request);
      assertBlueprintRecognition(registry, { ...source, blueprint: request.blueprint }, measured);
      assertBlueprintSteadyState(registry, measured, request.probes);
      if (!meetsProductionTargets(file.request, measured) || !meetsOperatingLimits(best.candidate.supplyAudit, measured)
        || !meetsReactorProduction(registry, best.candidate, measured)) {
        throw new Error("恢复的最优蓝图未通过原产率及循环供料验收。");
      }
    }
    return file;
  }
  const file = normalized as BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
  if ((file.request.options.warehouseBus as string) === "free") Object.assign(file.request.options, { warehouseBus: "corner" });
  validateTaskRequest(registry, file.request, !hasPlannerStarted(file.progress));
  const history = file.progress.areaHistory ?? [];
  // 未消费预算属于任务事实，不能随算法搜索池重置；旧分片归属由新调度重新建立。
  const unspent = previous?.unspentEvaluations;
  if (unspent !== undefined && (!Number.isSafeInteger(unspent) || unspent < 0)) {
    throw new Error("旧任务剩余预算无效，原始任务已保留。");
  }
  // v38 已记录原始分片归属和实绩。恢复这些事实，确定性分支从零选中开始。
  // AI-CORRECTION 2026-11-29：v39 的分片及计数同样属于任务事实；新尺寸目录重新派发其后续工作。
  // AI-CORRECTION 2026-12-02：v40 同样保留分片归属和已结算实绩，重新创建组合账本。
  const legacyParallel = hasCompatibleDelivery || value.algorithmVersion === "hierarchical-module-routing-38-reactor-routing"
    ? previous?.parallel : undefined;
  let checkpoint: PlannerCheckpoint = { ...emptyPlannerCheckpoint(), attempt: file.progress.candidateCount,
    evaluations: file.progress.evaluatedProposals, legacyHistoryLength: history.length,
    ...(unspent === undefined ? {} : { unspentEvaluations: unspent }),
    ...(legacyParallel ? { randomSeed: previous?.randomSeed, unspentEvaluationsOwner: previous?.unspentEvaluationsOwner,
      parallel: { count: legacyParallel.count, originTaskId: legacyParallel.originTaskId, baseAttempt: legacyParallel.baseAttempt,
        baseVariant: legacyParallel.baseVariant, baseEvaluations: legacyParallel.baseEvaluations,
        baseValidatedCandidates: legacyParallel.baseValidatedCandidates, requestKey: plannerRequestKey(file.request),
        nextShard: 0, ownedShards: [...legacyParallel.ownedShards],
        shards: legacyParallel.shards.map(shard => ({ index: shard.index, nextVariant: shard.nextVariant,
          attempts: shard.attempts, evaluations: shard.evaluations, validatedCandidates: shard.validatedCandidates,
          // v40 的逐外框统计含旧组合目录的输出策略。保留分片实绩总数，外框统计从新目录起算。
          // v42 的尺寸覆盖未检查任何新分组。
          // AI-CORRECTION 2026-12-04：v43 的覆盖未验证新放开的预摆分组。
          // Original code:
          // shapeVisits: hasV40Checkpoint || hasV42Checkpoint ? {} : shard.shapeVisits,
          // shapeEvaluations: hasV40Checkpoint || hasV42Checkpoint ? undefined : shard.shapeEvaluations, portfolio: { pools: [] }, pendingCandidate: null })),
          shapeVisits: hasV40Checkpoint || hasV42Checkpoint || hasV43Checkpoint ? {} : shard.shapeVisits,
          shapeEvaluations: hasV40Checkpoint || hasV42Checkpoint || hasV43Checkpoint ? undefined : shard.shapeEvaluations, portfolio: { pools: [] }, pendingCandidate: null })),
      },
    } : {}),
    failureSummary: migratePlannerFailureSummary(previous?.failureSummary, value.algorithmVersion,
      PLANNER_ALGORITHM_VERSION, file.progress.candidateCount, file.progress.evaluatedProposals) };
  if (file.request.blueprintSource) {
    if (!verify) throw new Error("算法更新后需要重新识别原始蓝图，请通过规划器继续任务。");
    const source = file.request.blueprintSource;
    let execution = blueprintRecognitionScene(registry, source);
    let report = await verify(execution);
    if (report.analysis) {
      execution = withBlueprintConverterStartup(registry, source, file.request.options, report.analysis, execution);
      report = await verify(execution);
    }
    const baseline = identifyBlueprintNetwork(registry, source, file.request.options, execution, report);
    if (JSON.stringify(baseline.request.plan) !== JSON.stringify(file.request.plan)) throw new Error("原图产率基线变化，请重新识别蓝图。");
    checkpoint = { ...checkpoint, blueprintBaseline: { candidate: baseline.candidate, report } };
  }
  let message = "算法已更新：历史统计与曲线已保留，搜索状态已重建。";
  if (file.checkpoint?.best) {
    // 跨版本只采信成品及其几何证据。人工草稿的实例映射与拓扑依赖旧种子，须由当前算法重新求解。
    // AI-CORRECTION 2026-11-29：v39 交付种子包含当前规则可复核的证据，通过实体验证和仿真才继续使用。
    // AI-REMOVED 2026-11-29:
    // Reason: 当前版本允许直接使用兼容成品的现有姿态和已确认拓扑证据完成重验。
    // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
    // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
    // Replacement: 先用当前交付规则校验 v39 结果，再仿真；更早成品仍使用既有迁移。
    // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
    // Original code:
    //     let candidate = file.request.manualLayout?.enabled ? null : migratePlannerCandidate(registry, file.request, file.checkpoint.best.candidate);
    let candidate: PlannerCandidate | null = null;
    if (hasCompatibleDelivery) {
      const settled = file.checkpoint.best.candidate;
      const hasGroup = !!file.request.manualLayout?.enabled && file.request.manualLayout.placements.length > 0;
      try {
        let seed = settled.seed;
        if (seed) {
          const seedRequest = restorePlannerOutputRequest(file.request, seed.network.request.options);
          const { manualLayout: manual, options: { warehouseBus: shape } } = seedRequest;
          const requestKey = plannerRequestKey(seedRequest);
          // v39 指纹省略显式默认物理边。只在旧指纹确实与同一请求的旧等义写法一致时补齐。
          const legacyRequest = hasV39Checkpoint && manual && manual.boundary.busEdges !== undefined && manualBoundarySides(shape).every(role =>
            manualBusEdge(shape, manual.boundary.busEdges, role) === manualBusEdge(shape, undefined, role))
            ? { ...seedRequest, manualLayout: { ...manual, boundary: { ...manual.boundary, busEdges: undefined } } } : undefined;
          seed = { ...seed, requestKey: legacyRequest && seed.requestKey === plannerRequestKey(legacyRequest) ? requestKey : seed.requestKey,
            network: { ...seed.network, manualTransform: hasGroup ? seed.network.manualTransform : undefined } };
          if (hasV43Checkpoint && seed.network.reactorProductionLayout) {
            const base = createManualProductionNetwork(registry, seedRequest);
            const reactorProductionIndex = reactorProductionIndexForLayout(registry, base, seed.network.reactorProductionLayout);
            seed = { ...seed, unitKey: undefined, groupPoseVisit: undefined, network: { ...seed.network, reactorProductionIndex } };
          }
          if (hasV40Checkpoint || hasV41Checkpoint) {
            // 从交付网表恢复人工实例和拓扑证据，旧路线及局部搜索游标不参与重验或启动。
            const { requestKey, network, wires, width, height } = seed;
            const restored = restorePlannerSeed(registry, seedRequest, { requestKey, network, wires, width, height, routes: [] });
            seed = capturePlannerSeed(seedRequest, restored.network, restored.wires, [], width, height);
          } else {
            restorePlannerSeed(registry, seedRequest, seed);
          }
        }
        // Original code: const current = { ...settled, manualTransform: hasGroup ? settled.manualTransform : undefined, seed };
        const execution = hasV43Checkpoint && seed?.network.reactorProductionLayout ? { ...settled.execution, collectAnalysis: true,
          observationSeconds: reactorProductionObservationSeconds(seed.network.nodes) } : settled.execution;
        const current = { ...settled, execution, manualTransform: hasGroup ? settled.manualTransform : undefined, seed };
        assertPlannerCandidateBounds(registry, current);
        assertPlannerWarehousePorts(registry, file.request, current);
        candidate = current;
      } catch {
        // 无法按当前约束恢复的成品不进入搜索种子池。
      }
    }
    const legacyCandidate = { ...file.checkpoint.best.candidate, seed: undefined };
    if (!candidate && !file.request.manualLayout?.enabled) {
      candidate = migratePlannerCandidate(registry, file.request, legacyCandidate);
    }
    if (!candidate && !file.request.blueprintSource && !file.request.manualLayout?.enabled
      && !hasPlannerAxisConstraints(resolvePlannerDimensionConstraint(registry, file.request))
      && !file.checkpoint.best.candidate.execution.blueprint.regions?.length) {
      for (const rotation of [90, 180, 270] as const) {
        candidate = migratePlannerCandidate(registry, file.request, legacyCandidate, rotation);
        if (candidate) break;
      }
    }
    if (candidate) {
      if (!verify) throw new Error("旧最优蓝图需要仿真验收后才能恢复，请通过规划器导入任务。");
      assertPlannerCandidateBounds(registry, candidate);
      const report = await verify(candidate.execution);
      if (report.status !== "completed") throw new Error("最优蓝图验收未完成，原始任务已保留。");
      if (meetsProductionTargets(file.request, report) && meetsOperatingLimits(candidate.supplyAudit, report)
        && meetsReactorProduction(registry, candidate, report)) {
        assertPlannerWarehousePorts(registry, file.request, candidate);
        if (file.request.blueprintSource) {
          assertBlueprintRecognition(registry, { ...file.request.blueprintSource, blueprint: candidate.execution.blueprint }, report);
          assertBlueprintSteadyState(registry, report, candidate.execution.probes);
          assertBlueprintPreserved(registry, file.request, checkpoint.blueprintBaseline!.candidate.seed!, candidate.execution.blueprint);
        }
        // 2026-11-07：在启动前重建完整种子，确保持久化的是可直接继续的检查点。
        if (!file.request.blueprintSource && !candidate.seed) candidate = { ...candidate,
          seed: reconstructVerifiedPlannerSeed(registry, file.request, candidate, report) };
        checkpoint.best = { candidate, report };
        checkpoint.savedBlueprintId = file.checkpoint.savedBlueprintId;
        checkpoint.result = { taskId: file.taskId, blueprint: candidate.execution.blueprint, folderId: null,
          manualTransform: candidate.manualTransform, metrics: candidate.metrics, connections: candidate.connections,
          // 2026-10-16：迁移成果也按净产率交付，避免把同物品外部输入计为新增产出。
          measuredOutputs: report.probes.filter(probe => file.request.plan.targets.some(target => target.itemId === probe.id))
            .map(probe => ({ itemId: probe.id, perMinute: plannerOutputPerMinute(file.request, report, probe.id) })), warmupSeconds: candidate.execution.warmupSeconds,
          observationSeconds: report.observationSeconds, elapsedMs: file.progress.elapsedMs };
      }
    }
    if (!checkpoint.best) message = "历史统计与曲线已保留；旧成果未通过当前验收，将重新寻找有效布局。";
  }
  const initialArea = file.request.options.initialArea ?? (file.progress.evaluatedProposals > 0 ? file.progress.initialArea : undefined);
  return parsePlannerTaskFile({ ...file, algorithmVersion: PLANNER_ALGORITHM_VERSION, checkpoint,
    progress: { ...file.progress, initialArea, status: "waiting", phase: "preparing", estimatedProgress: null, activeWorkerCount: 0,
      roundEvaluatedProposals: 0, bestArea: checkpoint.best?.candidate.metrics.area ?? null, areaHistory: history, message } }, registry);
}
