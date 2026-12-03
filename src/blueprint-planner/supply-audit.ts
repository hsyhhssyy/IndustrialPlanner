import type { RegistryContract } from "@/domain/registry/registry-contract";
import { PlannerSupplyRules } from "@/shared/planner-supply";
import { getPlannerPorts, plannerAdmissionBufferTarget, plannerLogisticsChannelKey, transportBufferCells, type PlannerPort } from "./geometry";
import type { PlannerNetwork, PlannerWire } from "./model";
import { PlannerCandidateError } from "./model";
import type { PlannerRouter } from "./router";

export interface PlannerSupplyAudit {
  readonly operatingLimits: readonly { entityId: string; itemId: string; perMinute: number }[];
  readonly splitterCount: number;
  readonly bufferedAdmissions: number;
  /** 自循环产出的真实通量必须覆盖全部计划消耗，不能靠罐体库存代替持续生产。 */
  readonly startupProduction?: readonly { entityId: string; itemId: string; perMinute: number }[];
  readonly startupStorage?: readonly { entityId: string; itemId: string }[];
}

/** 在交付前用实际路由长度核验，不以曼哈顿距离代替缓冲管道。 */
export function auditPlannerSupply(registry: RegistryContract, network: PlannerNetwork,
  wires: readonly PlannerWire[], routes: PlannerRouter["routes"]): PlannerSupplyAudit {
  const nodes = new Map(network.nodes.map(node => [node.entity.id, node]));
  const splitters = new Set(network.nodes.filter(node => ["pipe_splitter", "log_splitter"].includes(node.definition.id)).map(node => node.entity.id));
  // 2026-10-16：桥接器按库存通道追溯，横纵通道与相邻桥接器的被动回流必须分开处理。
  const channelKey = (port: PlannerWire["source"]) => plannerLogisticsChannelKey(nodes.get(port.entityId)!.definition, port);
  const connector = (port: PlannerWire["source"]) => registry.queries.resolveLogisticsRole(nodes.get(port.entityId)!.definition.id) === "connector";
  const rateOf = (id: string, itemId: string): number | null => {
    const node = nodes.get(id)!;
    for (const value of Object.values(node.entity.config)) {
      if (value && typeof value === "object" && "itemId" in value && value.itemId === itemId
        && "perMinuteLimit" in value && typeof value.perMinuteLimit === "number") return value.perMinuteLimit;
    }
    return null;
  };
  const sharedRateOf = (wire: PlannerWire, itemId: string, visited: Set<string>): { entityId: string; limit: number; share: number } | null => {
    const source = nodes.get(wire.source.entityId);
    if (!source || visited.has(channelKey(wire.source)) || wire.itemIds.length !== 1 || wire.itemIds[0] !== itemId) return null;
    const nextVisited = new Set(visited).add(channelKey(wire.source));
    if (registry.queries.resolveLogisticsRole(source.definition.id) === "admission") {
      const limit = rateOf(source.entity.id, itemId);
      return limit === null || Math.abs(wire.perMinute - limit) > 1e-6
        ? null : { entityId: source.entity.id, limit, share: limit };
    }
    if (connector(wire.source)) {
      const channels = new Set([channelKey(wire.source)]);
      for (let changed = true; changed;) {
        changed = false;
        for (const edge of wires) {
          const a = channelKey(edge.source), b = channelKey(edge.target);
          if (channels.has(a) && connector(edge.target) && !channels.has(b)) { channels.add(b); changed = true; }
          if (channels.has(b) && connector(edge.source) && !channels.has(a)) { channels.add(a); changed = true; }
        }
      }
      // 单进单出的被动通道岛不改变净限速；不把内部往返吞吐量当成新的供料。
      if (wires.some(edge => (channels.has(channelKey(edge.source)) || channels.has(channelKey(edge.target)))
        && (edge.itemIds.length !== 1 || edge.itemIds[0] !== itemId))) return null;
      const incoming = wires.filter(edge => channels.has(channelKey(edge.target)) && !channels.has(channelKey(edge.source)));
      const outgoing = wires.filter(edge => channels.has(channelKey(edge.source)) && !channels.has(channelKey(edge.target)));
      if (incoming.length !== 1 || outgoing.length !== 1 || outgoing[0] !== wire) return null;
      const upstream = sharedRateOf(incoming[0]!, itemId, new Set([...nextVisited, ...channels]));
      return upstream && Math.abs(wire.perMinute - upstream.share) <= 1e-6 ? upstream : null;
    }
    if (!splitters.has(source.entity.id)) return null;
    const outgoing = wires.filter(entry => entry.source.entityId === source.entity.id);
    const incoming = wires.filter(entry => entry.target.entityId === source.entity.id);
    if (outgoing.length < 2 || incoming.length !== 1 || !outgoing.includes(wire)
      || outgoing.some(entry => entry.itemIds.length !== 1 || entry.itemIds[0] !== itemId)) return null;
    const upstream = sharedRateOf(incoming[0]!, itemId, nextVisited);
    if (upstream === null) return null;
    const share = upstream.share / outgoing.length;
    if (outgoing.some(entry => Math.abs(entry.perMinute - share) > 1e-6)) return null;
    return { ...upstream, share };
  };
  const operatingLimits = new Map<string, { entityId: string; itemId: string; perMinute: number }>();
  for (const node of network.nodes) for (const demand of node.inputs) {
    if (!demand.storageGroupIds || !node.definition.recipeChannels.some(channel => channel.type === "consumption-channel"
      && channel.ingredientStorageGroupIds.some(id => demand.storageGroupIds!.includes(id)))) continue;
    const incoming = wires.filter(wire => wire.target.entityId === node.entity.id && wire.itemIds.includes(demand.itemId)
      && node.definition.portStorageBindings.some(binding => binding.portGroupId === node.definition.portGroups[wire.target.groupIndex]!.id
        && demand.storageGroupIds!.includes(binding.storageSlotGroupId)));
    if (!incoming.length) throw new PlannerCandidateError(`运行消耗没有供料：${node.entity.id}`);
    let limit = 0;
    let shared = false;
    for (const wire of incoming) {
      const rate = rateOf(wire.source.entityId, demand.itemId);
      // AI-REMOVED 2026-10-02:
      // Reason: 等流量分支允许在共同上游限速，不能只检查消费端的直接前驱。
      // Trigger: 用户要求计算分流后各支路实际份额，正确时省去下游准入口。
      // Evidence: wiring.ts 的 matchesSplitShares 与本文件 sharedRateOf 路径核对。
      // Replacement: 下方沿分流树追溯准入口并计算份额。
      // Risk: 只支持单一物料、没有汇流或旁路的可证明分流树。
      // Human Review: Required
      // Original code:
      // if (rate === null) throw new PlannerCandidateError(`运行消耗缺少准入口：${node.entity.id}`);
      if (rate === null) {
        const upstream = sharedRateOf(wire, demand.itemId, new Set());
        if (upstream === null || Math.abs(wire.perMinute - upstream.share) > 1e-6) {
          throw new PlannerCandidateError(`运行消耗缺少正确的上游准入口：${node.entity.id}`);
        }
        limit += upstream.share;
        shared = true;
        operatingLimits.set(upstream.entityId, { entityId: upstream.entityId, itemId: demand.itemId, perMinute: upstream.limit });
        continue;
      }
      limit += rate;
      operatingLimits.set(wire.source.entityId, { entityId: wire.source.entityId, itemId: demand.itemId, perMinute: rate });
    }
    if (limit > Math.ceil(demand.perMinute / 6 - 1e-6) * 6 + 1e-6) throw new PlannerCandidateError(`运行消耗准入口超出需求：${node.entity.id}`);
    if (shared && Math.abs(limit - demand.perMinute) > 1e-6) throw new PlannerCandidateError(`上游准入口分流份额不等于运行消耗：${node.entity.id}`);
  }
  const { bufferedAdmissions } = inspectSplitterAdmissionBuffers(registry, network, wires, routes, true);
  for (const id of splitters) {
    const outgoing = wires.filter(wire => wire.source.entityId === id);
    const priorities = new Set(outgoing.map(wire => nodes.get(id)!.entity.config[
      `portGroups[${wire.source.groupIndex}].ports[${wire.source.portIndex}].priorityGroup`]));
    if (priorities.size > 1) throw new PlannerCandidateError(`分流器不能通过优先级实现比例分配：${id}`);
    // AI-REMOVED 2026-10-07:
    // Reason: 普通生产输入的缓冲背压允许非等量分流；不能把分流器计划运量当作所有末端都必须限速的依据。
    // Trigger: 用户明确普通生产输入依靠缓冲区背压，要求支持单口暗管主管分流。
    // Evidence: 本任务供水 15/min 与 30/min 被非等量规则强制加准入口；工作消耗已有独立限速和审计。
    // Replacement: 本函数前段逐一检查 consumption-channel 的准入口及共享份额；普通支路由真实产量验收。
    // Risk: 不能省略工作消耗路径审计；普通背压启动过程可能延长。
    // Human Review: Required
    // Original code:
    // if (outgoing.every(wire => Math.abs(wire.perMinute - outgoing[0]!.perMinute) < 1e-6)) continue;
    // const metered = (wire: PlannerWire, visited: Set<string>): boolean => {
    //   if (visited.has(wire.target.entityId)) return false;
    //   const node = nodes.get(wire.target.entityId)!;
    //   const limit = wire.itemIds.length === 1 ? rateOf(node.entity.id, wire.itemIds[0]!) : null;
    //   if (limit !== null) return limit <= wire.perMinute + 1e-6;
    //   if (!registry.queries.isGeneralLogisticsDevice(node.definition.id)) return false;
    //   const children = wires.filter(child => child.source.entityId === node.entity.id);
    //   return children.length > 0 && children.every(child => metered(child, new Set(visited).add(node.entity.id)));
    // };
    // if (!outgoing.every(wire => metered(wire, new Set([id])))) throw new PlannerCandidateError(`非均分支路没有完整准入口约束：${id}`);
  }
  const rules = new PlannerSupplyRules(registry, network.request.plan, network.request.options.converterStartup);
  const startupProduction = network.nodes.flatMap(node => {
    const self = node.recipe ? rules.selfConsumption(node.recipe) : null;
    const outputs = self ? node.outputs.filter(flow => flow.itemId === self.itemId) : [];
    return self && outputs.length ? [{ entityId: node.entity.id, itemId: self.itemId,
      perMinute: outputs.reduce((sum, output) => sum + output.perMinute, 0) }] : [];
  });
  // 2026-10-16：识别原图不携带生成器的 startup 标记；原有循环储罐同样必须接受库存持续性检查。
  const startupItems = new Set(startupProduction.map(flow => flow.itemId));
  const startupStorage = network.nodes.filter(node => (node.purpose === "startup" && node.supplyTarget
    || network.request.blueprintSource && network.request.options.converterStartup === "tank"
      && node.outputs.some(flow => startupItems.has(flow.itemId)))
    && ["gas_storager_1", "liquid_storager_1"].includes(node.definition.id))
    .map(node => ({ entityId: node.entity.id, itemId: node.outputs[0]!.itemId }));
  return { operatingLimits: [...operatingLimits.values()], splitterCount: splitters.size, bufferedAdmissions, startupProduction, startupStorage };
}

// AI-REMOVED 2026-12-02:
// Reason: 原内联追踪器只执行全网硬审计，无法用同一规则比较原图局部改写前后的分流缓冲。
// Trigger: REQ-055 要求保留原图未改支路的验收范围，同时检查改写后缩短的实际分流路径。
// Evidence: 旧递归只累加 route.cells，显式桥作为网表节点时本体未计格。
// Replacement: 本文件 inspectSplitterAdmissionBuffers 与 geometry.ts 的缓冲目标及计格规则。
// Risk: 显式桥和端口上的有效限速覆盖会改变部分旧网表的间距结果。
// Human Review: Required
//
// Original code:
//   let bufferedAdmissions = 0;
//   for (const node of network.nodes) {
//     const rules = Object.values(node.entity.config).filter(value => value && typeof value === "object" && "perMinuteLimit" in value
//       && typeof value.perMinuteLimit === "number");
//     for (const rule of rules) {
//       const count = Math.ceil((rule as { perMinuteLimit: number }).perMinuteLimit / 6);
//       const inspect = (target: string, length: number, visited: Set<string>, port?: PlannerWire["source"]): boolean => {
//         const visitKey = port ? channelKey(port) : target;
//         // 2026-10-16：被动桥接器内的回流不增加可证明缓冲；只检查通向真实上游的简单路径。
//         if (visited.has(visitKey) && port && connector(port)) return false;
//         if (visited.has(visitKey)) throw new PlannerCandidateError("准入口上游物流循环无法证明缓冲长度。");
//         const nextVisited = new Set(visited).add(visitKey);
//         let found = false;
//         for (const wire of wires.filter(wire => wire.target.entityId === target && (!port || channelKey(wire.target) === channelKey(port)))) {
//           const route = routes.find(route => route.sourcePort === `${wire.source.entityId}/${wire.source.groupIndex}/${wire.source.portIndex}`
//             && route.targetPort === `${wire.target.entityId}/${wire.target.groupIndex}/${wire.target.portIndex}`);
//           if (!route) throw new PlannerCandidateError("供料审计缺少实际物流路径。");
//           const total = length + route.cells.length;
//           if (splitters.has(wire.source.entityId)) {
//             if (total < count) throw new PlannerCandidateError(`分流器到准入口仅 ${total} 格，至少需要 ${count} 格。`);
//             found = true;
//           } else if (registry.queries.isGeneralLogisticsDevice(nodes.get(wire.source.entityId)!.definition.id)) {
//             found = inspect(wire.source.entityId, total, nextVisited, wire.source) || found;
//           }
//         }
//         return found;
//       };
//       if (inspect(node.entity.id, 0, new Set())) bufferedAdmissions++;
//     }
//   }

/** 生成候选检查所有硬间距。原图交付用同一追踪器比较改写前后的最短分流路径。 */
export function inspectSplitterAdmissionBuffers(registry: RegistryContract, network: PlannerNetwork,
  wires: readonly PlannerWire[], routes: PlannerRouter["routes"], verify = false) {
  const nodes = new Map(network.nodes.map(node => [node.entity.id, node]));
  const incoming = new Map<string, PlannerWire[]>();
  for (const wire of wires) {
    const edges = incoming.get(wire.target.entityId);
    if (edges) edges.push(wire);
    else incoming.set(wire.target.entityId, [wire]);
  }
  const paths = new Map(routes.map(route => [`${route.sourcePort}>${route.targetPort}`, route]));
  const channelKey = (port: PlannerWire["source"]) => plannerLogisticsChannelKey(nodes.get(port.entityId)!.definition, port);
  const minimums = new Map<string, { length: number; count: number }>();
  let bufferedAdmissions = 0;
  for (const node of network.nodes) {
    const targets: { count: number; inlet?: PlannerPort }[] = registry.queries.resolveLogisticsRole(node.definition.id) === "admission"
      ? getPlannerPorts(registry, node.entity, node.definition, "input").flatMap(inlet => {
        const count = plannerAdmissionBufferTarget(node.entity, node.definition, inlet);
        return count > 0 ? [{ count, inlet }] : [];
      })
      : Object.values(node.entity.config).flatMap(value => value && typeof value === "object" && "perMinuteLimit" in value
        && typeof value.perMinuteLimit === "number" ? [{ count: Math.ceil(value.perMinuteLimit / 6) }] : []);
    for (const { count, inlet } of targets) {
      const reached = new Map<string, number>();
      const inspect = (target: string, length: number, visited: Set<string>, port?: PlannerWire["source"]): boolean => {
        const visitKey = port ? channelKey(port) : target;
        // 2026-10-16：被动桥接器内的回流不增加可证明缓冲；只检查通向真实上游的简单路径。
        if (visited.has(visitKey) && port && registry.queries.resolveLogisticsRole(nodes.get(port.entityId)!.definition.id) === "connector") return false;
        if (visited.has(visitKey)) {
          if (verify) throw new PlannerCandidateError("准入口上游物流循环无法证明缓冲长度。");
          return false;
        }
        if (!verify) {
          if (length >= (reached.get(visitKey) ?? Infinity)) return false;
          reached.set(visitKey, length);
        }
        const nextVisited = new Set(visited).add(visitKey);
        let found = false;
        for (const wire of incoming.get(target) ?? []) {
          if (port && channelKey(wire.target) !== channelKey(port)) continue;
          if (!port && inlet && (wire.target.groupIndex !== inlet.groupIndex || wire.target.portIndex !== inlet.portIndex)) continue;
          const { source, target: destination } = wire;
          const route = paths.get(`${source.entityId}/${source.groupIndex}/${source.portIndex}>${destination.entityId}/${destination.groupIndex}/${destination.portIndex}`);
          if (!route) {
            if (verify) throw new PlannerCandidateError("供料审计缺少实际物流路径。");
            continue;
          }
          const total = length + route.cells.length;
          const definitionId = nodes.get(source.entityId)!.definition.id;
          if (registry.queries.resolveLogisticsRole(definitionId) === "splitter") {
            if (verify && total < count) throw new PlannerCandidateError(`分流器到准入口仅 ${total} 格，至少需要 ${count} 格。`);
            const key = JSON.stringify([node.entity.id, count, source.entityId]);
            if (total < (minimums.get(key)?.length ?? Infinity)) minimums.set(key, { length: total, count });
            found = true;
          } else if (registry.queries.isGeneralLogisticsDevice(definitionId)) {
            found = inspect(source.entityId, total + transportBufferCells(registry, definitionId), nextVisited, source) || found;
          }
        }
        return found;
      };
      if (inspect(node.entity.id, 0, new Set())) bufferedAdmissions++;
    }
  }
  return { bufferedAdmissions, minimums };
}
