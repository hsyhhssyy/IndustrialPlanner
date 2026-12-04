import { assertManualBusEdges, normalizeManualBusEdges } from "@/shared/planner-manual-devices";
import { normalizePlannerProductionDimensionOptions } from "@/shared/planner-production-dimensions";
import { assertPlannerManualDimensionCompatibility, validatePlannerDimensionOptions } from "@/shared/planner-dimension-limits";
import { hasPlannerAxisConstraints } from "@/shared/planner-dimension-limits";
import { matchesPlannerDimensionConstraint, resolvePlannerDimensionConstraint } from "@/shared/planner-dimension-limits";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { getPlannerPorts } from "./geometry";
import type { PlannerNetwork, PlannerNode, PlannerWire } from "./model";
import type { PlannerRouter } from "./router";
import { transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
// Original code: import { manualBindingKey, matchesManualWarehousePort } from "@/shared/planner-manual-binding";
import { matchesManualWarehousePort } from "@/shared/planner-manual-binding";
import { assertManualFrameOutline, hasManualWarehouseEdges, manualFrameAnchor, manualWarehouseSide } from "./manual-frame";
import { assertManualEntities, isManualNode, manualNodeView, matchesManualPlacementNode } from "./manual-constraints";
import { preparePlantPreload } from "./support";
import { createManualProductionNetwork, selectManualReactorProduction } from "./manual-layout";
import { configuredReactorProductionChannels } from "./reactor-production";
import { assertPlannerSupplyExchangeProgress, type PlannerSupplyExchangeProgress } from "./equal-supply-exchange";

/** 续搜只序列化可变状态和 Registry id，不复制设备定义，也不把已验证结果作为可修改对象传入。 */
export interface PlannerSearchSeed {
  readonly unitKey?: string;
  /** 记录这个刚体姿态所处的分支访次，供候选区分原切片和重访。 */
  readonly groupPoseVisit?: number;
  /** 额度耗尽前未枚举完的同摆位供料配对。 */
  readonly supplyExchange?: PlannerSupplyExchangeProgress;
  readonly requestKey: string;
  readonly network: Omit<PlannerNetwork, "nodes"> & {
    readonly nodes: readonly (Omit<PlannerNode, "definition" | "recipe"> & { readonly recipeId: string | null })[];
  };
  readonly wires: readonly PlannerWire[];
  readonly routes: PlannerRouter["routes"];
  readonly width: number;
  readonly height: number;
}

const restoredSeeds = new WeakMap<PlannerSearchSeed, PlannerSearchSeed>();
const immutableSeeds = new WeakSet<PlannerSearchSeed>();

/** 已发布种子不可变；分片快照只复制访问计数，共享种子内容。 */
export function retainPlannerSeed(seed: PlannerSearchSeed, copy = false): PlannerSearchSeed {
  if (immutableSeeds.has(seed)) return seed;
  const restored = restoredSeeds.get(seed);
  if (copy && restored) return restored;
  const result = copy ? structuredClone(seed) : seed;
  const freeze = (value: unknown): void => {
    if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
    Object.freeze(value);
    for (const entry of Object.values(value)) freeze(entry);
  };
  freeze(result);
  immutableSeeds.add(result);
  if (copy) restoredSeeds.set(seed, result);
  return result;
}

const PLANNER_EXECUTION_KEY_OPTIONS = {
  budgetMs: 0, evaluationsPerRound: 0, concurrency: undefined, gpu: undefined,
  randomSeed: undefined, initialArea: undefined, stopAfterFirstSolution: undefined, stopAreaBelow: undefined, deterministicSearch: undefined,
};

/** 等义默认表示不重写种子绑定的约束，只采纳指纹已明确排除的执行控制。 */
export function withPlannerExecutionOptions(request: BlueprintPlannerRequest, options: BlueprintPlannerRequest["options"]): BlueprintPlannerRequest {
  const execution = Object.fromEntries(Object.keys(PLANNER_EXECUTION_KEY_OPTIONS)
    .filter(key => key in options || key in request.options).map(key => [key, Reflect.get(options, key)]));
  return { ...request, options: { ...request.options, ...execution } };
}

// AI-CORRECTION 2026-10-26：执行选项继续排除在生产约束指纹之外，保留现有任务/种子接口。
export function plannerRequestKey(request: BlueprintPlannerRequest): string {
  const boundary = request.manualLayout?.boundary;
  if (boundary) {
    assertManualBusEdges(request.options.warehouseBus, boundary.busEdges);
    // AI-REMOVED 2026-11-29: Reason: 显式选定默认物理侧仍是约束，和自动探索默认侧有不同几何域。
    // Trigger: 普通与高级 EDA 共用边组合。Evidence: 旧归一省略用户明确选择的默认边。
    // Replacement: 仅无显式覆盖时省略，显式值规范化。Risk: 旧成果需复验后重新计算种子指纹。Human Review: Required。
    // Original code:
    // const isDefault = manualBoundarySides(request.options.warehouseBus).every(role =>
    //   manualBusEdge(request.options.warehouseBus, boundary.busEdges, role) === manualBusEdge(request.options.warehouseBus, undefined, role));
    // request = { ...request, manualLayout: { ...request.manualLayout!, boundary: { ...boundary,
    //   busEdges: isDefault ? undefined : normalizeManualBusEdges(request.options.warehouseBus, boundary.busEdges) } } };
    request = { ...request, manualLayout: { ...request.manualLayout!, boundary: { ...boundary,
      busEdges: hasManualWarehouseEdges(request) ? normalizeManualBusEdges(request.options.warehouseBus, boundary.busEdges) : undefined } } };
  }
  if (!request.blueprintSource) request = { ...request, options: normalizePlannerProductionDimensionOptions(request.options),
    ...(request.manualLayout?.orientation === "free" ? { manualLayout: { ...request.manualLayout,
      boundary: { ...request.manualLayout.boundary, rotation: null } } } : {}) };
  const manual = request.manualLayout;
  const position = manual?.boundary?.position;
  // 两个轴均自由仅保留向导入口的区别，续算种子绑定的是实际求解约束。
  if (!request.blueprintSource && manual?.orientation === "fixed" && position
    && position.left === null && position.right === null && position.base === null && position.top == null) {
    request = { ...request, manualLayout: { ...manual, boundary: { ...manual.boundary, position: null } } };
  }
  // 拒绝模式与旧任务缺省同义，省略此字段以保留已有检查点的请求指纹。
  return JSON.stringify({ boundaryVersion: 1, ...request, options: { ...request.options,
    warehousePortPlacement: (request.options.warehousePortPlacement ?? "any") === "any" ? undefined : request.options.warehousePortPlacement,
    converterStartup: (request.options.converterStartup ?? "reject") === "reject" ? undefined : request.options.converterStartup,
    // 2026-10-17：执行控制不改变生产约束或布局种子的兼容性。
    // AI-REMOVED 2026-11-19:
    // Reason: 指纹排除项与等义输入的执行参数更新共用字段集合，避免清单漂移。
    // Trigger: live 默认策略展开不应改写旧检查点的请求绑定。
    // Evidence: plannerRequestKey 原执行字段与顺序保持不变。
    // Replacement: PLANNER_EXECUTION_KEY_OPTIONS、withPlannerExecutionOptions。
    // Risk: Low；原指纹字节及键顺序保持。Human Review: Required
    // Original code:
    // budgetMs: 0, evaluationsPerRound: 0, concurrency: undefined, gpu: undefined,
    // randomSeed: undefined, initialArea: undefined, stopAfterFirstSolution: undefined, stopAreaBelow: undefined, deterministicSearch: undefined } });
    ...PLANNER_EXECUTION_KEY_OPTIONS } });
}

export function capturePlannerSeed(request: BlueprintPlannerRequest, network: PlannerNetwork, wires: readonly PlannerWire[],
  routes: PlannerRouter["routes"], width: number, height: number, origin = { x: 0, y: 0 }): PlannerSearchSeed {
  const point = (p: { x: number; y: number }) => ({ x: p.x - origin.x, y: p.y - origin.y });
  const port = (p: PlannerWire["source"]) => ({ ...p, cell: point(p.cell), outside: point(p.outside) });
  return structuredClone({ requestKey: plannerRequestKey(request), width, height,
    routes: routes.map(route => ({ ...route, cells: route.cells.map(point) })),
    wires: wires.map(wire => ({ ...wire, source: port(wire.source), target: port(wire.target) })),
    network: { ...network,
      manualTransform: network.manualTransform && { ...network.manualTransform, translation: point(network.manualTransform.translation) },
      nodes: network.nodes.filter(node => request.blueprintSource || node.purpose !== "power" || node.manualFacility || node.manualPlacement).map(node => ({
      entity: { ...node.entity, position: point(node.entity.position) }, recipeId: node.recipe?.id ?? null,
      purpose: node.purpose, inputs: node.inputs, outputs: node.outputs, external: node.external,
      reactorChannels: node.reactorChannels,
      boundaryPort: node.boundaryPort,
      manualPlacement: node.manualPlacement && { ...node.manualPlacement, position: point(node.manualPlacement.position) },
      manualBoundarySide: node.manualBoundarySide, manualBoundaryReference: node.manualBoundaryReference, manualFacility: node.manualFacility,
      supplyTarget: node.supplyTarget, supplyTargets: node.supplyTargets, outputSource: node.outputSource, outputSources: node.outputSources,
    })) } });
}

export function restorePlannerSeed(registry: RegistryContract, request: BlueprintPlannerRequest, seed: PlannerSearchSeed) {
  if (seed.groupPoseVisit !== undefined && (!Number.isSafeInteger(seed.groupPoseVisit) || seed.groupPoseVisit < 0)) {
    throw new Error("续搜刚体姿态访次无效。");
  }
  assertPlannerSupplyExchangeProgress(seed.supplyExchange, seed.wires, seed.width, seed.height);
  validatePlannerDimensionOptions(request.options);
  assertPlannerManualDimensionCompatibility(request);
  if (seed.requestKey !== plannerRequestKey(request)) throw new Error("续搜布局与当前生产方案或供给条件不一致。");
  const snapshot = structuredClone(seed);
  const network: PlannerNetwork = { ...snapshot.network,
    request: { ...snapshot.network.request, manualLayout: request.manualLayout },
    nodes: snapshot.network.nodes.map(({ recipeId, ...node }) => {
    const definition = registry.queries.findEntityDefinition(node.entity.definitionId);
    const recipe = recipeId === null ? null : registry.queries.findRecipeDefinition(recipeId);
    if (!definition || (recipeId !== null && !recipe)) throw new Error("续搜布局引用了不存在的设备或配方。");
    return { ...node, definition, recipe };
  }) };
  const reactorIndex = network.reactorProductionIndex;
  const savedPools = network.nodes.filter(node => node.reactorChannels !== undefined);
  if (!request.blueprintSource && network.nodes.some(node => {
    const configured = configuredReactorProductionChannels(node.definition, node.entity.config);
    return configured.length > 1 && (!reactorIndex || !network.reactorProductionLayout
      || configured.length !== node.reactorChannels?.length);
  })) throw new Error("续搜蓝图的反应池多通道配置缺少完整生产分组。");
  if (reactorIndex !== undefined || network.reactorProductionLayout !== undefined || savedPools.length) {
    if (!reactorIndex || request.blueprintSource) throw new Error("续搜反应池缺少生产分组索引。");
    const expected = createManualProductionNetwork(registry, request);
    selectManualReactorProduction(registry, expected, reactorIndex);
    const expectedPools = expected.nodes.filter(node => node.reactorChannels !== undefined);
    if (expected.reactorProductionLayout?.id !== network.reactorProductionLayout?.id
      || JSON.stringify(expected.reactorProductionLayout) !== JSON.stringify(network.reactorProductionLayout)
      || savedPools.length !== expectedPools.length) throw new Error("续搜反应池生产分组与当前计划不一致。");
    const flows = (items: PlannerNode["inputs"]) => items.map(flow =>
      [flow.itemId, flow.perMinute, flow.storageGroupIds?.slice().sort() ?? []] as const)
      .sort(([left], [right]) => left.localeCompare(right));
    for (const pool of expectedPools) {
      const saved = savedPools.find(node => node.entity.id === pool.entity.id);
      if (!saved || saved.definition.id !== pool.definition.id || saved.recipe?.id !== pool.recipe?.id
        || JSON.stringify(saved.reactorChannels) !== JSON.stringify(pool.reactorChannels)
        || JSON.stringify(saved.entity.config.channelRecipes) !== JSON.stringify(pool.entity.config.channelRecipes)
        || JSON.stringify(flows(saved.inputs)) !== JSON.stringify(flows(pool.inputs))
        || JSON.stringify(flows(saved.outputs)) !== JSON.stringify(flows(pool.outputs))) {
        throw new Error("续搜反应池通道、负荷或净物流与当前计划不一致。");
      }
    }
  }
  const limits = resolvePlannerDimensionConstraint(registry, request);
  if (!request.blueprintSource && (network.baseSide !== 2 || !matchesPlannerDimensionConstraint(limits, seed.width, seed.height, 2))) {
    throw new Error("续搜布局底边必须位于下方，尺寸按横向底边与纵向侧边解释。");
  }
  if (limits && hasPlannerAxisConstraints(limits) && (network.baseSide === undefined
    || ![0, 1, 2, 3].includes(network.baseSide)
    || !matchesPlannerDimensionConstraint(limits, seed.width, seed.height, network.baseSide)
    || network.manualBoundaryRotation !== undefined && network.baseSide !== (2 + network.manualBoundaryRotation / 90) % 4)) {
    throw new Error("续搜底边方向或精确长度与当前约束不一致。");
  }
  if (request.manualLayout?.enabled) {
    // AI-REMOVED 2026-11-29:
    // Reason: 种子应按实际组成员和独立的存取口所属边恢复。
    // Trigger: 无摆位不需要变换，同一存取口同时摆位/指定边需要对应同一实例。
    // Evidence: 旧恢复强制 manualBoundaryRotation；组成员仅按占地与朝向随意匹配。
    // Replacement: 下方按实际实体及每条约束一次对齐。
    // Risk: v39 只有通过当前约束的种子可复用。
    // Human Review: Required
    // Original code:
    //     assertManualEntities(registry, request, network.nodes.map(node => node.entity), network.manualTransform);
    //     assertManualFrameOutline(request.manualLayout, network.manualTransform, seed);
    //     const manual = request.manualLayout;
    //     if (network.manualBoundaryRotation !== 0) {
    //       throw new Error("续搜存取线方向与人工约束不一致。");
    //     }
    //     const used = new Set<string>();
    //     for (const node of network.nodes) {
    //       const reference = node.manualBoundaryReference;
    //       node.manualBoundarySide = undefined;
    //       if (!reference) continue;
    //       const assignment = manual.boundary.assignments.find(entry => entry.referenceNode.id === reference.id);
    //       const view = { id: node.entity.id, definitionId: node.definition.id, recipeId: node.recipe?.id ?? null,
    //         purpose: node.purpose as typeof reference.purpose, inputs: node.inputs, outputs: node.outputs };
    //       // AI-REMOVED 2026-11-21: Reason: topology 身份匹配仍须核验真实设备与配方，不能仅信任持久化引用。
    //       // Trigger: REQ051 恢复通道审计。Evidence: manualBindingKey(topology) 仅返回 id。
    //       // Replacement: 下方与 matchManualPlacements 一致的设备、配方与职责校验。
    //       // Risk: 篡改种子将被明确拒绝。Human Review: Required。
    //       // Original code:
    //       // if (!assignment || used.has(reference.id) || manualBindingKey(view, manual.mode) !== manualBindingKey(assignment.referenceNode, manual.mode)) {
    //       if (!assignment || used.has(reference.id) || node.definition.id !== assignment.referenceNode.definitionId
    //         || manual.mode !== "device" && (node.recipe?.id ?? null) !== assignment.referenceNode.recipeId
    //         || manualBindingKey(view, manual.mode) !== manualBindingKey(assignment.referenceNode, manual.mode)) {
    //         throw new Error("续搜存取口职责与人工约束不一致。");
    //       }
    //       used.add(reference.id);
    //       node.manualBoundaryReference = assignment.referenceNode;
    //       node.manualBoundarySide = manualWarehouseSide(network, assignment.side);
    //     }
    //     if (used.size !== manual.boundary.assignments.length) throw new Error("续搜丢失人工存取口边关联。");
    //     // 约束来自任务请求；种子只保存候选，不能通过省略固定标记绕过后续搜索约束。
    //     for (const node of network.nodes) {
    //       node.manualPlacement = request.manualLayout.placements.map(placement => transformManualPlacement(placement,
    //         registry.queries.findEntityDefinition(placement.referenceNode.definitionId)!, network.manualTransform!)).find(placement => placement.position.x === node.entity.position.x
    //         && placement.position.y === node.entity.position.y && placement.rotation === node.entity.rotation
    //         && placement.referenceNode.definitionId === node.definition.id);
    //       Object.assign(node, { manualFacility: request.manualLayout.facilities.some(facility => facility.id === node.entity.id) });
    //     }
    //   }
    const manual = request.manualLayout;
    if (!manual.placements.length) network.manualTransform = undefined;
    network.manualBoundaryRotation = undefined;
    assertManualEntities(registry, request, network.nodes.map(node => node.entity), network.manualTransform);
    assertManualFrameOutline(manual, network.manualTransform, seed);
    const transform = network.manualTransform;
    if (transform) {
      const anchor = manualFrameAnchor(registry, network, transform.rotation, seed);
      if (!anchor || anchor.x !== undefined && transform.translation.x !== anchor.x
        || anchor.y !== undefined && transform.translation.y !== anchor.y) throw new Error("续搜预摆设备组未保持锁定的边界。");
    }
    const manualNodes = network.nodes.filter(node => isManualNode(registry, node));
    // AI-CORRECTION 2026-12-04：恢复用同一物理实体匹配，指定配方可以位于任意已验证通道。
    // const compatible = (node: typeof manualNodes[number], reference: NonNullable<typeof node.manualBoundaryReference>) =>
    // node.definition.id === reference.definitionId
    // && (manual.mode === "device" || (node.recipe?.id ?? null) === reference.recipeId)
    // && manualBindingKey(manualNodeView(node), manual.mode) === manualBindingKey(reference, manual.mode);
    const used = new Set<string>();
    const placed = new Map<string, (typeof manual.placements)[number]>();
    for (const source of manual.placements) {
      const pose = transformManualPlacement(source, registry.queries.findEntityDefinition(source.referenceNode.definitionId)!, transform!);
      // Original code: const matches = manualNodes.filter(node => !placed.has(node.entity.id) && compatible(node, source.referenceNode)
      const matches = manualNodes.filter(node => !placed.has(node.entity.id)
        && matchesManualPlacementNode(manualNodeView(node), source.referenceNode, manual.mode, node.reactorChannels?.map(channel => channel.recipeId))
        && node.entity.position.x === pose.position.x && node.entity.position.y === pose.position.y && node.entity.rotation === pose.rotation);
      const node = matches.find(node => node.manualPlacement?.referenceNode.id === source.referenceNode.id) ?? matches[0];
      if (!node) throw new Error("续搜丢失预摆设备的实例绑定。");
      placed.set(node.entity.id, pose);
    }
    for (const node of network.nodes) {
      node.manualPlacement = placed.get(node.entity.id);
      Object.assign(node, { manualFacility: manual.facilities.some(facility => facility.id === node.entity.id) });
      const reference = node.manualBoundaryReference;
      node.manualBoundarySide = undefined;
      if (!reference) continue;
      const assignment = manual.boundary.assignments.find(entry => entry.referenceNode.id === reference.id);
      // AI-CORRECTION 2026-12-03：逐口同时校验种子引用和实际实体。普通预摆继续按模式匹配。
      // Original code: if (!assignment || used.has(reference.id) || !isManualNode(registry, node) || !compatible(node, assignment.referenceNode)
      if (!assignment || used.has(reference.id) || !isManualNode(registry, node)
        || !matchesManualWarehousePort(reference, assignment.referenceNode)
        || !matchesManualWarehousePort(manualNodeView(node), assignment.referenceNode)
        || placed.size && [...placed.values()].some(pose => pose.referenceNode.id === reference.id)
          && node.manualPlacement?.referenceNode.id !== reference.id) throw new Error("续搜存取口职责与高级约束不一致。");
      used.add(reference.id);
      node.manualBoundaryReference = assignment.referenceNode;
      node.manualBoundarySide = manualWarehouseSide(network, assignment.side);
    }
    if (used.size !== manual.boundary.assignments.length) throw new Error("续搜丢失存取口所属边。");
  }
  const nodes = new Map(network.nodes.map(node => [node.entity.id, node]));
  preparePlantPreload(registry, network);
  const wires = snapshot.wires.map(wire => {
    const resolve = (port: PlannerWire["source"]) => {
      const node = nodes.get(port.entityId);
      if (!node) throw new Error("续搜连接引用了不存在的设备。");
      const current = getPlannerPorts(registry, node.entity, node.definition, port.direction)
        .find(entry => entry.groupIndex === port.groupIndex && entry.portIndex === port.portIndex);
      if (!current) throw new Error("续搜连接引用了不存在的端口。");
      return current;
    };
    return { ...wire, source: resolve(wire.source), target: resolve(wire.target) };
  });
  return { network, wires };
}

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 bfffa8d70a2d472e8cd15d538019aa425bb3795726faf6486d03d18c75acbc54。
// Replacement: src/blueprint-planner/search-seed.ts 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/search-seed.ts):
// import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
// import type { RegistryContract } from "@/domain/registry/registry-contract";
// import { getPlannerPorts } from "./geometry";
// import type { PlannerNetwork, PlannerNode, PlannerWire } from "./model";
// import type { PlannerRouter } from "./router";
// import type { PlannerSearchStatistics } from "./search-types";
//
// /** 续搜只序列化可变状态和 Registry id，不复制设备定义，也不把已验证结果作为可修改对象传入。 */
// export interface PlannerSearchSeed {
//   /** 当前保存边界下共同几何裁判确认的静态断连数；普通可行布局与完整成果省略时为零。 */
//   readonly disconnectedWires?: number;
//   /** 当前 Router 静态图的共同通道容量缺口下界；不包含上述单线不可达数。 */
//   readonly capacityDeficit?: number;
//   /** 已完成候选的固定评分，供成果池沿用与 Host 相同的同面积选优规则。 */
//   readonly quality?: PlannerSearchStatistics["quality"];
//   readonly requestKey: string;
//   readonly network: Omit<PlannerNetwork, "nodes"> & {
//     readonly nodes: readonly (Omit<PlannerNode, "definition" | "recipe"> & { readonly recipeId: string | null })[];
//   };
//   readonly wires: readonly PlannerWire[];
//   readonly routes: PlannerRouter["routes"];
//   readonly width: number;
//   readonly height: number;
// }
//
// // 2026-10-23：复用既有补电保留标记，不新增持久化字段；false表示种子必须保留真实供电节点。
// type PlannerPartialState = Pick<PlannerSearchSeed, "wires" | "routes" | "disconnectedWires" | "capacityDeficit"> & {
//   readonly network?: Pick<PlannerNetwork, "deferPowerPlacement">;
// };
//
// /** 未完成路径与静态通道缺口共同决定进展；同缺口数先保留可达状态，再比较待接距离。 */
// // AI-CORRECTION 2026-10-21：加入多线共享通道的容量缺口；同总缺口先比较单线可达性，再比较容量和距离。
// // AI-CORRECTION 2026-10-22：静态必要条件优先于未完成路径，再比较断连、缺线和距离；避免已证容量不足的多连线状态挤掉可行入口。
// export function plannerPartialRank(seed: PlannerPartialState): readonly [number, number, number, number] {
//   const disconnected = seed.disconnectedWires ?? 0, capacity = seed.capacityDeficit ?? 0, count = Math.max(1, seed.wires.length);
//   if (![disconnected, capacity].every(value => Number.isSafeInteger(value) && value >= 0) || disconnected + capacity > seed.wires.length) {
//     throw new Error("部分布局的静态断连计数无效。");
//   }
//   const routed = new Set(seed.routes.map(route => `${route.sourcePort}>${route.targetPort}`));
//   const distance = seed.wires.reduce((sum, wire) => {
//     const key = `${wire.source.entityId}/${wire.source.groupIndex}/${wire.source.portIndex}>${wire.target.entityId}/${wire.target.groupIndex}/${wire.target.portIndex}`;
//     return sum + (Math.abs(wire.source.outside.x - wire.target.outside.x) + Math.abs(wire.source.outside.y - wire.target.outside.y))
//       * (routed.has(key) ? 0.05 : 1);
//   }, 0);
//   // AI-REMOVED 2026-10-22:
//   // Reason: 总缺口混合必要约束违例和暂未布线路径，淘汰静态安全入口。
//   // Trigger: 胶囊 54/63 缺口 0 被 60/63 缺口 1 覆盖。
//   // Evidence: Windows probe531～533 的真实共享池保留结果。
//   // Replacement: 下方可行性优先四元组，全部调用方共用。
//   // Risk: 搜索顺序改变，须按原种子与预算冷启动复核。
//   // Human Review: Required
//   // Original code:
//   // return [(seed.wires.length - seed.routes.length + disconnected + capacity) / count,
//   //   disconnected / count, capacity / count, distance / count];
//   // AI-REMOVED 2026-10-23:
//   // Reason: 同为静态安全时，原缺线项无法区分未供电全通与已完成真实供电的部分进展。
//   // Trigger: 实际v60软饮联合返回33/34已供电状态未保留，raw34/34无供电继续占优。
//   // Evidence: Windows664完整CPU/实际供电/33缓存合法、D0/C0，并与663最终输出完全相同。
//   // Replacement: 下方先比较真实供电状态，再比较同阶段缺线路径；静态必要条件仍优先。
//   // Risk: 跨阶段未完成池顺序改变，须完整Windows候选及原seed20M/50M验证。
//   // Human Review: Required
//   // Original code:
//   // return [(disconnected + capacity) / count, disconnected / count,
//   //   (seed.wires.length - seed.routes.length) / count, distance / count];
//   // AI-CORRECTION 2026-10-23：第三项为供电完成阶段+同阶段缺线比例；未知/延后补电不声称覆盖完成。
//   const deferredPower = Number(seed.network?.deferPowerPlacement !== false);
//   return [(disconnected + capacity) / count, disconnected / count,
//     deferredPower + (seed.wires.length - seed.routes.length) / count, distance / count];
// }
//
// /** 局部修复、本批快照与跨批缓存使用同一排序，避免低距离的静态断路覆盖实际进展。 */
// export function comparePlannerPartialSeeds(left: PlannerPartialState,
//   right: PlannerPartialState): number {
//   const a = plannerPartialRank(left), b = plannerPartialRank(right);
//   return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
// }
//
// const restoredSeeds = new WeakMap<PlannerSearchSeed, PlannerSearchSeed>();
// const immutableSeeds = new WeakSet<PlannerSearchSeed>();
//
// /** 已发布种子不可变；分片快照只复制访问计数，共享种子内容。 */
// export function retainPlannerSeed(seed: PlannerSearchSeed, copy = false): PlannerSearchSeed {
//   if (immutableSeeds.has(seed)) return seed;
//   const restored = restoredSeeds.get(seed);
//   if (copy && restored) return restored;
//   const result = copy ? structuredClone(seed) : seed;
//   const freeze = (value: unknown): void => {
//     if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
//     Object.freeze(value);
//     for (const entry of Object.values(value)) freeze(entry);
//   };
//   freeze(result);
//   immutableSeeds.add(result);
//   if (copy) restoredSeeds.set(seed, result);
//   return result;
// }
//
// export function plannerRequestKey(request: BlueprintPlannerRequest): string {
// AI-REMOVED 2026-11-21: Reason: 批量编辑误插入归档区的活动行。Trigger: request is not defined。
// Evidence: 专项加载失败。Replacement: 活动plannerRequestKey。Risk: Low。Human Review: Required。
// Original code:
//   if (!request.blueprintSource) request = { ...request, options: normalizePlannerProductionDimensionOptions(request.options) };
//   // 拒绝模式与旧任务缺省同义，省略此字段以保留已有检查点的请求指纹。
//   return JSON.stringify({ boundaryVersion: 1, ...request, options: { ...request.options,
//     warehousePortPlacement: (request.options.warehousePortPlacement ?? "any") === "any" ? undefined : request.options.warehousePortPlacement,
//     converterStartup: (request.options.converterStartup ?? "reject") === "reject" ? undefined : request.options.converterStartup,
//     // 2026-10-17：执行控制不改变生产约束或布局种子的兼容性。
//     budgetMs: 0, evaluationsPerRound: 0, concurrency: undefined, gpu: undefined,
//     randomSeed: undefined, initialArea: undefined, stopAfterFirstSolution: undefined, deterministicSearch: undefined } });
// }
//
// export function capturePlannerSeed(request: BlueprintPlannerRequest, network: PlannerNetwork, wires: readonly PlannerWire[],
//   routes: PlannerRouter["routes"], width: number, height: number, origin = { x: 0, y: 0 }): PlannerSearchSeed {
//   const point = (p: { x: number; y: number }) => ({ x: p.x - origin.x, y: p.y - origin.y });
//   const port = (p: PlannerWire["source"]) => ({ ...p, cell: point(p.cell), outside: point(p.outside) });
//   return structuredClone({ requestKey: plannerRequestKey(request), width, height,
//     routes: routes.map(route => ({ ...route, cells: route.cells.map(point) })),
//     wires: wires.map(wire => ({ ...wire, source: port(wire.source), target: port(wire.target) })),
//     // 2026-10-21：已进入联合布局的供电设施属于可续搜状态；仅延后补电的种子继续过滤派生桩位。
//     network: { ...network, nodes: network.nodes.filter(node => request.blueprintSource || network.deferPowerPlacement === false || node.purpose !== "power").map(node => ({
//       entity: { ...node.entity, position: point(node.entity.position) }, recipeId: node.recipe?.id ?? null,
//       purpose: node.purpose, inputs: node.inputs, outputs: node.outputs, external: node.external,
//       boundaryPort: node.boundaryPort,
//       supplyTarget: node.supplyTarget, supplyTargets: node.supplyTargets, outputSource: node.outputSource, outputSources: node.outputSources,
//     })) } });
// }
//
// export function restorePlannerSeed(registry: RegistryContract, request: BlueprintPlannerRequest, seed: PlannerSearchSeed) {
//   if (seed.requestKey !== plannerRequestKey(request)) throw new Error("续搜布局与当前生产方案或供给条件不一致。");
//   const snapshot = structuredClone(seed);
//   const network: PlannerNetwork = { ...snapshot.network, nodes: snapshot.network.nodes.map(({ recipeId, ...node }) => {
//     const definition = registry.queries.findEntityDefinition(node.entity.definitionId);
//     const recipe = recipeId === null ? null : registry.queries.findRecipeDefinition(recipeId);
//     if (!definition || (recipeId !== null && !recipe)) throw new Error("续搜布局引用了不存在的设备或配方。");
//     return { ...node, definition, recipe };
//   }) };
//   const nodes = new Map(network.nodes.map(node => [node.entity.id, node]));
//   const wires = snapshot.wires.map(wire => {
//     const resolve = (port: PlannerWire["source"]) => {
//       const node = nodes.get(port.entityId);
//       if (!node) throw new Error("续搜连接引用了不存在的设备。");
//       const current = getPlannerPorts(registry, node.entity, node.definition, port.direction)
//         .find(entry => entry.groupIndex === port.groupIndex && entry.portIndex === port.portIndex);
//       if (!current) throw new Error("续搜连接引用了不存在的端口。");
//       return current;
//     };
//     return { ...wire, source: resolve(wire.source), target: resolve(wire.target) };
//   });
//   return { network, wires };
// }
//
