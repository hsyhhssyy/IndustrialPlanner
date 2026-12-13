import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import type {
  DefaultPortPriority,
  DefaultPortPriorityConnection,
  DefaultPortPriorityContext,
} from "@/domain/registry/types/default-port-priority";
import { resolvePortPriorityGroupOverrideKey } from "@/shared/port-priority-groups";
import { LOGISTICS_DEFINITION_ID_BY_KIND_AND_ROLE } from "./logistics-definition-ids";

const belt = LOGISTICS_DEFINITION_ID_BY_KIND_AND_ROLE.belt;
const pipe = LOGISTICS_DEFINITION_ID_BY_KIND_AND_ROLE.pipe;
const priorityNeighborIds = new Set<string>([belt.splitter, pipe.splitter, belt.converger, pipe.converger]);

interface PortCompetitionGroup {
  readonly direction: "input" | "output";
  readonly logistics: typeof belt | typeof pipe;
  readonly portKeys: Set<string>;
}

function collectPortCompetitionGroups(definition: EntityDefinition): Iterable<PortCompetitionGroup> {
  const storageGroupIds = new Set(definition.storageSlotGroups.map(({ id }) => id));
  const groups = new Map<string, PortCompetitionGroup>();
  for (const portGroup of definition.portGroups) {
    if (portGroup.direction === "bidirectional") continue;
    const bindingIds = definition.portStorageBindings
      .filter((binding) => binding.portGroupId === portGroup.id)
      .map((binding) => binding.storageSlotGroupId);
    // 引擎为未绑定端口按方向生成一个合成节点。同方向的显式存储组各对应一个节点。
    const nodeIds = bindingIds.length === 0
      ? [`synthetic-${portGroup.direction}`]
      : bindingIds.filter((id) => storageGroupIds.has(id));
    for (const nodeId of nodeIds) {
      const key = JSON.stringify([portGroup.direction, portGroup.kind, portGroup.isPipe, nodeId]);
      const group = groups.get(key) ?? {
        direction: portGroup.direction,
        logistics: portGroup.isPipe ? pipe : belt,
        portKeys: new Set<string>(),
      };
      for (const port of portGroup.ports) {
        group.portKeys.add(resolvePortPriorityGroupOverrideKey(portGroup.id, port.id));
      }
      groups.set(key, group);
    }
  }
  return groups.values();
}

/** 设备身份与游戏组合规则均归 Registry；调用者只提供直接连接事实。 */
export function resolveDefaultPortPriorityGroups(
  definition: EntityDefinition | undefined,
  context: DefaultPortPriorityContext,
): readonly DefaultPortPriority[] | null {
  // AI-REMOVED 2026-12-12:
  // Reason: 目标设备白名单限制了相同端口连接规则的适用范围。
  // Trigger: #56 要求将规则扩展到反应池和扩容反应池之外的设备。
  // Evidence: 现有查询已收到实际端口连接，设备定义已提供各端口的方向和运输类型。
  // Replacement: 本函数按反应池例外和端口的 isPipe 字段计算分流器及汇流器匹配。
  // Risk: 已保存布局的派生默认优先级可能变化，显式设置由调用方保留。
  // Human Review: Required
  //
  // Original code:
  // const inputSplitterId = definition.id === "storager_1" || definition.id === belt.converger
  //   ? belt.splitter
  //   : definition.id === "udpipe_loader_2" || definition.id === pipe.converger
  //     ? pipe.splitter
  //     : null;
  // const outputConvergerId = definition.id === "storager_1"
  //   ? belt.converger
  //   : definition.id === "udpipe_unloader_2"
  //     ? pipe.converger
  //     : null;
  // if (inputSplitterId === null && outputConvergerId === null) return null;
  if (definition === undefined || definition.id === "mix_pool_1" || definition.id === "mix_pool_2") return null;
  if (!context.connections.some((connection) => priorityNeighborIds.has(connection.neighborDefinitionId))) return null;

  // AI-REMOVED 2026-12-13:
  // Reason: 整台设备的端口并不共享同一个物流仲裁节点。
  // Trigger: 分开固体和流体等独立端口的默认优先级。
  // Evidence: Dense 入口目标节点和出口来源节点按方向、物品域和带管分别仲裁。
  // Replacement: 本函数逐组比较，collectPortCompetitionGroups 按存储绑定构建各组。
  // Risk: 原先对单口或独立存储组生效的自动优先级将恢复定义值。
  // Human Review: Required
  //
  // Original code:
  // const result: DefaultPortPriority[] = [];
  // const inputPorts = definition.portGroups
  //   .filter((group) => group.direction === "input")
  //   .flatMap((group) => group.ports.map((port) => ({
  //     portGroupId: group.id,
  //     portId: port.id,
  //     key: `${group.id}:${port.id}`,
  //     splitterId: (group.isPipe ? pipe : belt).splitter,
  //   })));
  // const inputSplitterIds = new Map(inputPorts.map((port) => [port.key, port.splitterId]));
  // const upstream = context.connections.flatMap((connection) => {
  //   const key = `${connection.portGroupId}:${connection.portId}`;
  //   const splitterId = inputSplitterIds.get(key);
  //   return splitterId === undefined ? [] : [{
  //     key,
  //     placementOrder: connection.neighborPlacementOrder,
  //     fromSplitter: connection.neighborDefinitionId === splitterId,
  //   }];
  // });
  // const splitterKeys = new Set(upstream.filter((connection) => connection.fromSplitter).map((connection) => connection.key));
  //
  // if (splitterKeys.size > 0) {
  //   // 同一设备连接多个端口时次序相同；只比较实际连接的上游，不比较接收设备自身。
  //   const last = upstream.reduce((latest, connection) =>
  //     connection.placementOrder > latest.placementOrder ? connection : latest);
  //   const splitterPriority = last.fromSplitter ? 9 : 1;
  //   for (const port of inputPorts) {
  //     result.push({
  //       portGroupId: port.portGroupId,
  //       portId: port.portId,
  //       priorityGroup: splitterKeys.has(port.key) ? splitterPriority : 10 - splitterPriority,
  //     });
  //   }
  // }
  //
  // const convergerKeys = new Set(context.connections
  //   .filter((connection) => connection.neighborDefinitionId === belt.converger || connection.neighborDefinitionId === pipe.converger)
  //   .map((connection) => `${connection.neighborDefinitionId}:${connection.portGroupId}:${connection.portId}`));
  // for (const group of definition.portGroups) {
  //   if (group.direction !== "output") continue;
  //   const convergerId = (group.isPipe ? pipe : belt).converger;
  //   for (const port of group.ports) {
  //     if (convergerKeys.has(`${convergerId}:${group.id}:${port.id}`)) {
  //       result.push({ portGroupId: group.id, portId: port.id, priorityGroup: 9 });
  //     }
  //   }
  // }
  // return result.length === 0 ? null : result;

  const connectionsByPort = new Map<string, DefaultPortPriorityConnection[]>();
  for (const connection of context.connections) {
    const key = resolvePortPriorityGroupOverrideKey(connection.portGroupId, connection.portId);
    const entries = connectionsByPort.get(key) ?? [];
    entries.push(connection);
    connectionsByPort.set(key, entries);
  }

  const priorityByPort = new Map<string, number | null>();
  for (const { direction, logistics, portKeys } of collectPortCompetitionGroups(definition)) {
    if (portKeys.size < 2) continue;

    if (direction === "output") {
      for (const portKey of portKeys) {
        if (connectionsByPort.get(portKey)?.some((connection) => connection.neighborDefinitionId === logistics.converger)) {
          priorityByPort.set(portKey, 9);
        }
      }
      continue;
    }

    const splitterKeys = new Set<string>();
    let latest: DefaultPortPriorityConnection | undefined;
    for (const portKey of portKeys) {
      for (const connection of connectionsByPort.get(portKey) ?? []) {
        if (connection.neighborDefinitionId === logistics.splitter) splitterKeys.add(portKey);
        // 同一设备连接多个端口时次序相同；只比较实际连接的上游，不比较接收设备自身。
        if (latest === undefined || connection.neighborPlacementOrder > latest.neighborPlacementOrder) {
          latest = connection;
        }
      }
    }

    const splitterPriority = latest?.neighborDefinitionId === logistics.splitter ? 9 : 1;
    for (const portKey of portKeys) {
      const priority = splitterKeys.size === 0
        ? null
        : (splitterKeys.has(portKey) ? splitterPriority : 10 - splitterPriority);
      // 一个物理端口只存一个优先级；不同节点的默认结果不一致时沿用定义值。
      if (!priorityByPort.has(portKey)) priorityByPort.set(portKey, priority);
      else if (priorityByPort.get(portKey) !== priority) priorityByPort.set(portKey, null);
    }
  }

  const result: DefaultPortPriority[] = [];
  for (const direction of ["input", "output"] as const) {
    for (const group of definition.portGroups) {
      if (group.direction !== direction) continue;
      for (const port of group.ports) {
        const priorityGroup = priorityByPort.get(resolvePortPriorityGroupOverrideKey(group.id, port.id));
        if (typeof priorityGroup === "number") result.push({ portGroupId: group.id, portId: port.id, priorityGroup });
      }
    }
  }
  return result.length === 0 ? null : result;
}
