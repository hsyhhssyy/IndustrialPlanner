import { PlannerRandom, assertPlannerRandomState, plannerRandomSeed } from "./search-random";

/** 每项决策单独抽样；布局种子不再承担策略编号的职责。 */
export interface PlannerAttemptStrategy {
  /** 完整依赖图的分割深度；0 为融合搜索，不读取成功子布局。 */
  readonly partitionDepth?: number;
  /** 具体尺寸、设备及逻辑拓扑的稳定身份；存在时禁止 Worker 切换组合。 */
  readonly unitKey?: string;
  /** 显式设备候选选定的原图减量集合；空集表示保留全部设备。 */
  readonly unitReduction?: readonly string[];
  /** 直接搜索已验证成果的真实设备与连接，不用无身份种子替代另一组合。 */
  readonly unitReference?: string;
  readonly reactorCursor?: number;
  /** 生产通道和设备分组的确定性索引，独立于借池接线。 */
  readonly reactorProductionIndex?: string;
  readonly restart: boolean;
  readonly reduce: boolean;
  readonly conduitTopology: "shared" | "trunk" | "local";
  readonly outputSeed: number;
  readonly portfolioSeed: number;
  readonly reductionSeed: number;
  readonly matchingSeed: number;
  readonly placementSeed: number;
  readonly packingSeed: number;
  readonly branchOutput?: string;
  readonly branchPacking?: string;
  // AI-REMOVED 2026-11-29:
  // Reason: 局部刚体姿态使用通用执行访次顺序覆盖。
  // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
  // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
  // Replacement: groupPoseVisit 只用于候选内姿态。
  // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
  // Original code:
  //   /** 人工摆位与相容职责分配的随机入口，独立于实际派发编号。 */
  //   readonly preparationVariant?: number;
  /** 从零开始的分支执行访次。每次切片的重试沿用原先选中的姿态。 */
  readonly groupPoseVisit?: number;
  readonly converterSeed: number;
  readonly boundarySeed: number;
  readonly outlineSeed: number;
  readonly layoutSeed: number;
}

export interface PlannerDimensionRandomState {
  state: number;
  visits: number;
  restarts: number[];
  reductions: number[];
  topologies: number[];
}

const TOPOLOGIES = ["shared", "trunk", "local"] as const;

/** 单次直接调用也走同一 PRNG；variant 只作为可复现的调用身份。 */
export function plannerAttemptStrategy(variant: number): PlannerAttemptStrategy {
  const strategy = sample(new PlannerRandom(plannerRandomSeed(`attempt/${variant}`)));
  // 独立调用也交错探索普通接法和借池接法；正式任务由单元目录提供游标。
  return variant % 4 === 1 ? { ...strategy, reactorCursor: Math.floor(variant / 4) + 1 } : strategy;
}

function sample(random: PlannerRandom): PlannerAttemptStrategy {
  return { restart: random.integer(4) === 0, reduce: random.integer(2) === 0,
    conduitTopology: TOPOLOGIES[random.integer(3)]!, outputSeed: random.next(), portfolioSeed: random.next(),
    reductionSeed: random.next(), matchingSeed: random.next(), placementSeed: random.next(), packingSeed: random.next(),
    converterSeed: random.next(), boundarySeed: random.next(), outlineSeed: random.next(), layoutSeed: random.next() };
}

/** 按尺寸而非分片轮次维护覆盖；返回副本，由 Host 在本次搜索结算时提交。 */
export function nextPlannerStrategy(seed: number, dimension: string, previous?: PlannerDimensionRandomState) {
  const state: PlannerDimensionRandomState = previous ? structuredClone(previous) : {
    state: plannerRandomSeed(`${seed}/${dimension}`), visits: 0, restarts: [], reductions: [], topologies: [],
  };
  const random = new PlannerRandom(state.state);
  const take = (bag: number[], values: readonly number[]) => {
    if (!bag.length) bag.push(...random.shuffle(values));
    return bag.pop()!;
  };
  // 各自打乱，避免把两个轮转表按相同索引绑定；不枚举策略的笛卡尔积。
  const restart = take(state.restarts, [0, 0, 0, 1]) === 1;
  const reduce = take(state.reductions, [0, 1]) === 1;
  const conduitTopology = TOPOLOGIES[take(state.topologies, [0, 1, 2])]!;
  const strategy = { ...sample(random), restart, reduce, conduitTopology };
  state.state = random.state; state.visits++;
  return { strategy, state };
}

export function assertPlannerStrategyStates(states: Record<string, PlannerDimensionRandomState>, attempts: number): void {
  if (!states || typeof states !== "object" || Array.isArray(states)) throw new Error("尺寸随机检查点无效。");
  let visits = 0;
  for (const [key, state] of Object.entries(states)) {
    if (!/^\d+\/\d+\/(?:[0-3]|any)\/(?:\d+|any)$/.test(key) || !state) throw new Error("尺寸随机检查点无效。");
    const [width, height] = key.split("/").map(Number);
    if (width! < 1 || width! > 70 || height! < 1 || height! > 70) throw new Error("尺寸随机检查点无效。");
    assertPlannerRandomState(state.state);
    if (!Number.isSafeInteger(state.visits) || state.visits < 1) throw new Error("尺寸随机访问计数无效。");
    for (const [bag, values] of [[state.restarts, [0, 0, 0, 1]], [state.reductions, [0, 1]], [state.topologies, [0, 1, 2]]] as const) {
      if (!Array.isArray(bag) || bag.length !== (values.length - state.visits % values.length) % values.length
        || bag.some(value => !(values as readonly number[]).includes(value))
        || values.some(value => bag.filter(entry => entry === value).length > values.filter(entry => entry === value).length)) {
        throw new Error("策略轮转检查点无效。");
      }
    }
    visits += state.visits;
  }
  if (visits > attempts) throw new Error("尺寸随机访问次数超过分片搜索次数。");
}

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 d2746282f38520f78761fb59b746142e88f001498f41641754438fb180123a08。
// Replacement: src/blueprint-planner/strategy-schedule.ts 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/strategy-schedule.ts):
// import { PlannerRandom, assertPlannerRandomState, plannerRandomSeed } from "./search-random";
//
// /** 每项决策单独抽样；布局种子不再承担策略编号的职责。 */
// export interface PlannerAttemptStrategy {
//   readonly restart: boolean;
//   readonly reduce: boolean;
//   readonly conduitTopology: "shared" | "trunk" | "local";
//   readonly outputSeed: number;
//   readonly portfolioSeed: number;
//   readonly reductionSeed: number;
//   readonly matchingSeed: number;
//   readonly placementSeed: number;
//   readonly packingSeed: number;
//   readonly converterSeed: number;
//   readonly boundarySeed: number;
//   readonly outlineSeed: number;
//   readonly layoutSeed: number;
// }
//
// export interface PlannerDimensionRandomState {
//   state: number;
//   visits: number;
//   restarts: number[];
//   reductions: number[];
//   topologies: number[];
// }
//
// const TOPOLOGIES = ["shared", "trunk", "local"] as const;
//
// /** 单次直接调用也走同一 PRNG；variant 只作为可复现的调用身份。 */
// export function plannerAttemptStrategy(variant: number): PlannerAttemptStrategy {
//   return sample(new PlannerRandom(plannerRandomSeed(`attempt/${variant}`)));
// }
//
// function sample(random: PlannerRandom): PlannerAttemptStrategy {
//   return { restart: random.integer(4) === 0, reduce: random.integer(2) === 0,
//     conduitTopology: TOPOLOGIES[random.integer(3)]!, outputSeed: random.next(), portfolioSeed: random.next(),
//     reductionSeed: random.next(), matchingSeed: random.next(), placementSeed: random.next(), packingSeed: random.next(),
//     converterSeed: random.next(), boundarySeed: random.next(), outlineSeed: random.next(), layoutSeed: random.next() };
// }
//
// /** 普通构网复用连接随机流，独立选择备用供液口与逐点合流；不绑定物品、尺寸或另一项结构选择。 */
// export function plannerConnectionChoices(seed: number) {
//   const random = new PlannerRandom(seed);
//   return { spareSupplyPorts: random.integer(2) === 0, serialConvergers: random.integer(2) === 0 };
// }
//
// /** 按尺寸而非分片轮次维护覆盖；返回副本，由 Host 在本次搜索结算时提交。 */
// export function nextPlannerStrategy(seed: number, dimension: string, previous?: PlannerDimensionRandomState) {
//   const state: PlannerDimensionRandomState = previous ? structuredClone(previous) : {
//     state: plannerRandomSeed(`${seed}/${dimension}`), visits: 0, restarts: [], reductions: [], topologies: [],
//   };
//   const random = new PlannerRandom(state.state);
//   const take = (bag: number[], values: readonly number[]) => {
//     if (!bag.length) bag.push(...random.shuffle(values));
//     return bag.pop()!;
//   };
//   // 各自打乱，避免把两个轮转表按相同索引绑定；不枚举策略的笛卡尔积。
//   const restart = take(state.restarts, [0, 0, 0, 1]) === 1;
//   const reduce = take(state.reductions, [0, 1]) === 1;
//   const conduitTopology = TOPOLOGIES[take(state.topologies, [0, 1, 2])]!;
//   const strategy = { ...sample(random), restart, reduce, conduitTopology };
//   state.state = random.state; state.visits++;
//   return { strategy, state };
// }
//
// export function assertPlannerStrategyStates(states: Record<string, PlannerDimensionRandomState>, attempts: number): void {
//   if (!states || typeof states !== "object" || Array.isArray(states)) throw new Error("尺寸随机检查点无效。");
//   let visits = 0;
//   for (const [key, state] of Object.entries(states)) {
//     if (!/^\d+\/\d+\/(?:[0-3]|any)\/(?:\d+|any)$/.test(key) || !state) throw new Error("尺寸随机检查点无效。");
//     const [width, height] = key.split("/").map(Number);
//     if (width! < 1 || width! > 70 || height! < 1 || height! > 70) throw new Error("尺寸随机检查点无效。");
//     assertPlannerRandomState(state.state);
//     if (!Number.isSafeInteger(state.visits) || state.visits < 1) throw new Error("尺寸随机访问计数无效。");
//     for (const [bag, values] of [[state.restarts, [0, 0, 0, 1]], [state.reductions, [0, 1]], [state.topologies, [0, 1, 2]]] as const) {
//       if (!Array.isArray(bag) || bag.length !== (values.length - state.visits % values.length) % values.length
//         || bag.some(value => !(values as readonly number[]).includes(value))
//         || values.some(value => bag.filter(entry => entry === value).length > values.filter(entry => entry === value).length)) {
//         throw new Error("策略轮转检查点无效。");
//       }
//     }
//     visits += state.visits;
//   }
//   if (visits > attempts) throw new Error("尺寸随机访问次数超过分片搜索次数。");
// }
//
