import { describe, expect, it } from "vitest";
import { createRegistryContract, snapshotRegistry } from "@/registry";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import { ItemDomainFlag } from "@/domain/shared/item-domain-flags";
import type { DefaultPortPriorityConnection } from "@/domain/registry/types/default-port-priority";

const registry = createRegistryContract();
const connection = (
  portId: string,
  neighborDefinitionId: string,
  neighborPlacementOrder: number,
  portGroupId = "item_input",
): DefaultPortPriorityConnection => ({ portGroupId, portId, neighborDefinitionId, neighborPlacementOrder });

describe("Registry 特殊默认端口优先级", () => {
  it.each([
    [0, [9, 9, 1]],
    [1, [9, 9, 1]],
    [2, [1, 1, 9]],
  ])("最后放置入口 %s 的上游时整组切换", (last, expected) => {
    const result = registry.queries.resolveDefaultPortPriorityGroups({
      definitionId: "storager_1",
      connections: [
        connection("in_s_0", "log_splitter", last === 0 ? 9 : 0),
        connection("in_s_1", "log_splitter", last === 1 ? 9 : 1),
        connection("in_s_2", "belt_straight_1x1", last === 2 ? 9 : 2),
      ],
    });
    expect(result?.map((port) => port.priorityGroup)).toEqual(expected);
  });

  it("空入口属于其他组，只有实际连接的上游参与顺序比较", () => {
    expect(registry.queries.resolveDefaultPortPriorityGroups({
      definitionId: "storager_1",
      connections: [connection("in_s_0", "log_splitter", 2)],
    })?.map((port) => port.priorityGroup)).toEqual([9, 1, 1]);
  });

  it("普通输入、空连接和无规则设备返回 null", () => {
    for (const definitionId of ["storager_1", "belt_straight_1x1", "missing-definition"]) {
      expect(registry.queries.resolveDefaultPortPriorityGroups({ definitionId, connections: [] })).toBeNull();
    }
    expect(registry.queries.resolveDefaultPortPriorityGroups({
      definitionId: "storager_1",
      connections: [connection("in_s_0", "belt_straight_1x1", 2)],
    })).toBeNull();
  });

  it("协议储存箱绑定多个槽组仍每口只调整一次，下游次序不影响入口", () => {
    const definition = registry.queries.findEntityDefinition("storager_1")!;
    expect(definition.portStorageBindings.filter(({ portGroupId }) => portGroupId === "item_input")).toHaveLength(6);
    expect(definition.portStorageBindings.filter(({ portGroupId }) => portGroupId === "item_output")).toHaveLength(6);
    const result = registry.queries.resolveDefaultPortPriorityGroups({
      definitionId: "storager_1",
      connections: [
        connection("in_s_0", "log_splitter", 1),
        connection("in_s_1", "belt_straight_1x1", 2),
        { portGroupId: "item_output", portId: "out_n_0", neighborDefinitionId: "log_converger", neighborPlacementOrder: 100 },
      ],
    });
    expect(result).toEqual([
      { portGroupId: "item_input", portId: "in_s_0", priorityGroup: 1 },
      { portGroupId: "item_input", portId: "in_s_1", priorityGroup: 9 },
      { portGroupId: "item_input", portId: "in_s_2", priorityGroup: 9 },
      { portGroupId: "item_output", portId: "out_n_0", priorityGroup: 9 },
    ]);
  });
});

// AI-REMOVED 2026-12-13:
// Reason: 旧用例要求同一设备的所有入口争夺同一优先级。
// Trigger: 默认优先级改为按共享存储、方向、物品域和运输类型独立计算。
// Evidence: 精炼炉的固体入口与液体入口绑定不同的槽组，液体入、出口各只有一口。
// Replacement: 下方混合固液和混合固气测试。
// Risk: Low
// Human Review: Required
//
// Original code:
// it.each([
//   [3, [9, 1, 1, 9]],
//   [1, [1, 9, 9, 1]],
// ])("固液混合设备比较全部实际连接的上游，管道分流器顺序为 %s", (pipeSplitterOrder, expected) => {
//   const result = registry.queries.resolveDefaultPortPriorityGroups({
//     definitionId: "furnance_1_liquid",
//     connections: [
//       connection("in_s_0", "log_splitter", 0),
//       connection("in_s_1", "belt_straight_1x1", 2),
//       { portGroupId: "fluid_input", portId: "in_e_1", neighborDefinitionId: "pipe_splitter", neighborPlacementOrder: pipeSplitterOrder },
//     ],
//   });
//   expect(result?.map((port) => port.priorityGroup)).toEqual(expected);
// });

it.each([3, 1])("精炼炉固体端口独立计算，管道分流器放置次序为 %s", (pipeSplitterOrder) => {
  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId: "furnance_1_liquid",
    connections: [
      connection("in_s_0", "log_splitter", 0),
      connection("in_s_1", "belt_straight_1x1", 2),
      connection("in_e_1", "pipe_splitter", pipeSplitterOrder, "fluid_input"),
      connection("out_w_1", "pipe_converger", 4, "fluid_output"),
      connection("out_n_0", "log_converger", 5, "item_output"),
      connection("out_n_1", "belt_straight_1x1", 6, "item_output"),
    ],
  })).toEqual([
    { portGroupId: "item_input", portId: "in_s_0", priorityGroup: 1 },
    { portGroupId: "item_input", portId: "in_s_1", priorityGroup: 9 },
    { portGroupId: "item_input", portId: "in_s_2", priorityGroup: 9 },
    { portGroupId: "item_output", portId: "out_n_0", priorityGroup: 9 },
  ]);
});

it("固气转化机的固体入口、气体出口和设备消耗入口独立计算", () => {
  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId: "transmuter_2_gastrans",
    connections: [
      connection("in_s_1", "log_splitter", 0),
      connection("in_s_3", "belt_straight_1x1", 1),
      connection("in_s_2", "pipe_splitter", 2, "consume_input"),
      connection("out_w_1", "pipe_converger", 3, "gas_output"),
      connection("out_w_3", "pipe_straight_1x1", 4, "gas_output"),
    ],
  })).toEqual([
    { portGroupId: "item_input", portId: "in_s_1", priorityGroup: 1 },
    { portGroupId: "item_input", portId: "in_s_3", priorityGroup: 9 },
    { portGroupId: "gas_output", portId: "out_w_1", priorityGroup: 9 },
  ]);
});

it("相同气体介质和运输类型也不能跨原料槽和设备消耗槽比较", () => {
  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId: "transmuter_2_solidtrans",
    connections: [
      connection("in_e_1", "pipe_splitter", 0, "gas_input"),
      connection("in_e_3", "pipe_straight_1x1", 1, "gas_input"),
      connection("in_s_2", "pipe_splitter", 2, "consume_input"),
    ],
  })).toEqual([
    { portGroupId: "gas_input", portId: "in_e_1", priorityGroup: 1 },
    { portGroupId: "gas_input", portId: "in_e_3", priorityGroup: 9 },
  ]);
});

it("管道桥接器两轴分别按各自上游次序和直连汇流器调整", () => {
  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId: "pipe_connector",
    connections: [
      connection("in_n", "pipe_splitter", 2, "fluid_input_ns"),
      connection("in_s", "pipe_straight_1x1", 1, "fluid_input_ns"),
      connection("in_w", "pipe_splitter", 0, "fluid_input_ew"),
      connection("in_e", "pipe_straight_1x1", 3, "fluid_input_ew"),
      connection("out_n", "pipe_converger", 4, "fluid_output_ns"),
      connection("out_w", "pipe_straight_1x1", 5, "fluid_output_ew"),
      connection("out_e", "pipe_converger", 6, "fluid_output_ew"),
    ],
  })).toEqual([
    { portGroupId: "fluid_input_ns", portId: "in_n", priorityGroup: 9 },
    { portGroupId: "fluid_input_ns", portId: "in_s", priorityGroup: 1 },
    { portGroupId: "fluid_input_ew", portId: "in_w", priorityGroup: 1 },
    { portGroupId: "fluid_input_ew", portId: "in_e", priorityGroup: 9 },
    { portGroupId: "fluid_output_ns", portId: "out_n", priorityGroup: 9 },
    { portGroupId: "fluid_output_ew", portId: "out_e", priorityGroup: 9 },
  ]);
});

function registryWithDefinition(definition: EntityDefinition) {
  const snapshot = snapshotRegistry(registry);
  return createRegistryContract({
    ...snapshot,
    entityDefinitions: snapshot.entityDefinitions.map((entity) => entity.id === definition.id ? definition : entity),
  });
}

it.each([
  { label: "同物品域同运输类型", portTraits: {}, line: "pipe_straight_1x1", expected: [1, 9, 9, 9] },
  { label: "不同物品域", portTraits: { kind: ItemDomainFlag.Gas }, line: "pipe_straight_1x1", expected: [9, 1] },
  { label: "不同运输类型", portTraits: { isPipe: false }, line: "belt_straight_1x1", expected: [9, 1] },
])("同方向同槽绑定的两组端口 $label 时应用对应优先级", ({ portTraits, line, expected }) => {
  const bridge = registry.queries.findEntityDefinition("pipe_connector")!;
  const updatedRegistry = registryWithDefinition({
    ...bridge,
    portGroups: bridge.portGroups.map((group) => group.id === "fluid_input_ew" ? { ...group, ...portTraits } : group),
    portStorageBindings: bridge.portStorageBindings.map((binding) => binding.portGroupId === "fluid_input_ew"
      ? { ...binding, storageSlotGroupId: "ns_buffer" }
      : binding),
  });

  const result = updatedRegistry.queries.resolveDefaultPortPriorityGroups({
    definitionId: bridge.id,
    connections: [
      connection("in_n", "pipe_splitter", 0, "fluid_input_ns"),
      connection("in_e", line, 1, "fluid_input_ew"),
    ],
  });
  expect(result?.map(({ priorityGroup }) => priorityGroup)).toEqual(expected);
});

it.each([false, true])("部分交叠的存储组保留冲突端口的默认值，反向遍历为 %s", (reverse) => {
  const bridge = registry.queries.findEntityDefinition("pipe_connector")!;
  const northSouth = bridge.portGroups.find(({ id }) => id === "fluid_input_ns")!;
  const eastWest = bridge.portGroups.find(({ id }) => id === "fluid_input_ew")!;
  const northSouthBinding = bridge.portStorageBindings.find(({ portGroupId }) => portGroupId === northSouth.id)!;
  const eastWestBinding = bridge.portStorageBindings.find(({ portGroupId }) => portGroupId === eastWest.id)!;
  const shared = { ...eastWest, id: "shared_input", ports: [eastWest.ports[0]!] };
  const portGroups = [
    { ...northSouth, ports: [northSouth.ports[0]!] },
    shared,
    { ...eastWest, ports: [eastWest.ports[1]!] },
  ];
  const portStorageBindings = [
    northSouthBinding,
    eastWestBinding,
    { ...northSouthBinding, id: "bind_shared_ns", portGroupId: shared.id },
    { ...eastWestBinding, id: "bind_shared_ew", portGroupId: shared.id },
  ];
  const updatedRegistry = registryWithDefinition({
    ...bridge,
    portGroups: reverse ? portGroups.reverse() : portGroups,
    portStorageBindings: reverse ? portStorageBindings.reverse() : portStorageBindings,
  });

  const result = updatedRegistry.queries.resolveDefaultPortPriorityGroups({
    definitionId: bridge.id,
    connections: [
      connection("in_n", "pipe_straight_1x1", 3, northSouth.id),
      connection("in_w", "pipe_splitter", 2, shared.id),
      connection("in_e", "pipe_straight_1x1", 1, eastWest.id),
    ],
  });
  expect(result).toHaveLength(2);
  expect(result).toEqual(expect.arrayContaining([
    { portGroupId: northSouth.id, portId: "in_n", priorityGroup: 9 },
    { portGroupId: eastWest.id, portId: "in_e", priorityGroup: 1 },
  ]));
});

it.each([
  ["log_splitter", "log_converger", "belt_straight_1x1", "item_input", "item_output"],
  ["pipe_splitter", "pipe_converger", "pipe_straight_1x1", "fluid_input", "fluid_output"],
])("%s 仅调整多口出口，%s 仅调整多口入口", (splitter, converger, straight, input, output) => {
  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId: splitter,
    connections: [
      connection("in_n", splitter, 0, input),
      connection("out_e", converger, 1, output),
      connection("out_w", straight, 2, output),
    ],
  })).toEqual([{ portGroupId: output, portId: "out_e", priorityGroup: 9 }]);

  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId: converger,
    connections: [
      connection("in_n", splitter, 0, input),
      connection("in_e", straight, 1, input),
      connection("out_s", converger, 2, output),
    ],
  })).toEqual([
    { portGroupId: input, portId: "in_n", priorityGroup: 1 },
    { portGroupId: input, portId: "in_e", priorityGroup: 9 },
    { portGroupId: input, portId: "in_w", priorityGroup: 9 },
  ]);
});

it.each([
  ["belt_straight_1x1", [connection("in_w", "log_splitter", 0), connection("out_e", "log_converger", 1, "item_output")]],
  ["pipe_straight_1x1", [connection("in_w", "pipe_splitter", 0, "fluid_input"), connection("out_e", "pipe_converger", 1, "fluid_output")]],
  ["udpipe_loader_1", [connection("in_w_1", "pipe_splitter", 0, "fluid_input")]],
  ["udpipe_unloader_1", [connection("out_e_1", "pipe_converger", 0, "fluid_output")]],
] as const)("%s 的单口方向保持定义值", (definitionId, connections) => {
  expect(registry.queries.resolveDefaultPortPriorityGroups({ definitionId, connections })).toBeNull();
});

it("多口暗管入口和出口在同组仅接一口时仍应用默认优先级", () => {
  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId: "udpipe_loader_2",
    connections: [connection("in_w_1", "pipe_splitter", 0, "fluid_input")],
  })).toEqual([
    { portGroupId: "fluid_input", portId: "in_w_1", priorityGroup: 9 },
    { portGroupId: "fluid_input", portId: "in_w_2", priorityGroup: 1 },
  ]);
  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId: "udpipe_unloader_2",
    connections: [connection("out_e_2", "pipe_converger", 0, "fluid_output")],
  })).toEqual([{ portGroupId: "fluid_output", portId: "out_e_2", priorityGroup: 9 }]);
});

it("分流器与汇流器只改变运输类型对应且方向正确的端口", () => {
  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId: "furnance_1_liquid",
    connections: [
      connection("in_s_0", "pipe_splitter", 0),
      connection("in_s_1", "log_converger", 1),
      { portGroupId: "fluid_input", portId: "in_e_1", neighborDefinitionId: "log_splitter", neighborPlacementOrder: 2 },
      { portGroupId: "fluid_output", portId: "out_w_1", neighborDefinitionId: "log_converger", neighborPlacementOrder: 3 },
      { portGroupId: "item_output", portId: "out_n_0", neighborDefinitionId: "pipe_converger", neighborPlacementOrder: 4 },
      { portGroupId: "item_output", portId: "out_n_1", neighborDefinitionId: "log_splitter", neighborPlacementOrder: 5 },
    ],
  })).toBeNull();
});

it.each(["mix_pool_1", "mix_pool_2"])("%s 直连分流器和汇流器仍保留设备默认值", (definitionId) => {
  expect(registry.queries.resolveDefaultPortPriorityGroups({
    definitionId,
    connections: [
      connection("in_s_1", "log_splitter", 0),
      { portGroupId: "item_output", portId: "out_n_1", neighborDefinitionId: "log_converger", neighborPlacementOrder: 1 },
      { portGroupId: "fluid_input", portId: "in_e_1", neighborDefinitionId: "pipe_splitter", neighborPlacementOrder: 2 },
      { portGroupId: "fluid_output_a", portId: "out_w_1", neighborDefinitionId: "pipe_converger", neighborPlacementOrder: 3 },
    ],
  })).toBeNull();
});
