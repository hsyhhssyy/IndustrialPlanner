import type { BlueprintPlannerManualBindingMode, BlueprintPlannerManualLayout, BlueprintPlannerManualNode, BlueprintPlannerManualPlacementIssue } from "@/domain/blueprint-planner";

/** 绑定建筑、指定具体存取口或冻结拓扑时，需要核对用户确认的设备清单。 */
export function manualNeedsPreparation(manual: BlueprintPlannerManualLayout | undefined): boolean {
  return !!manual?.enabled && (manual.mode === "topology" || manual.placements.length > 0 || manual.boundary.assignments.length > 0);
}

/** 规划分配与待摆列表共享同一套兼容身份，避免界面重复提供已被固定位置占用的职责。 */
export function manualBindingKey(node: BlueprintPlannerManualNode, mode: BlueprintPlannerManualBindingMode): string {
  if (mode === "topology") return node.id;
  if (mode === "device") return JSON.stringify([node.definitionId]);
  // 源汇设备没有生产配方，物料方向与种类才是其职责；负荷和流量顺序不影响兼容性。
  return JSON.stringify(node.recipeId !== null ? [node.definitionId, node.recipeId]
    : [node.definitionId, null, node.purpose,
      [...new Set(node.inputs.map(flow => flow.itemId))].sort(),
      [...new Set(node.outputs.map(flow => flow.itemId))].sort()]);
}

/** 显式存取口是独立实例。输入和输出分别按物品集合比较，流量拆分与顺序不改变职责。 */
export function matchesManualWarehousePort(node: BlueprintPlannerManualNode, reference: BlueprintPlannerManualNode): boolean {
  const sameItems = (left: BlueprintPlannerManualNode["inputs"], right: BlueprintPlannerManualNode["inputs"]) => {
    const leftItems = new Set(left.map(flow => flow.itemId));
    const rightItems = new Set(right.map(flow => flow.itemId));
    return leftItems.size === rightItems.size && [...leftItems].every(id => rightItems.has(id));
  };
  return node.id === reference.id && node.definitionId === reference.definitionId && node.recipeId === reference.recipeId
    && node.purpose === reference.purpose && sameItems(node.inputs, reference.inputs) && sameItems(node.outputs, reference.outputs);
}

export function matchManualPlacements(nodes: readonly BlueprintPlannerManualNode[], placements: readonly { readonly referenceNode: BlueprintPlannerManualNode }[],
  mode: BlueprintPlannerManualBindingMode, offset = 0): {
    assignments: Map<string, BlueprintPlannerManualNode>; issues: BlueprintPlannerManualPlacementIssue[];
  } {
  const assignments = new Map<string, BlueprintPlannerManualNode>(), issues: BlueprintPlannerManualPlacementIssue[] = [];
  const groups = new Map<string, { readonly referenceNode: BlueprintPlannerManualNode }[]>();
  const references = new Map(placements.map(placement => [placement.referenceNode.id, placement]));
  for (const placement of references.values()) {
    const key = manualBindingKey(placement.referenceNode, mode);
    groups.set(key, [...groups.get(key) ?? [], placement]);
  }
  for (const [key, group] of groups) {
    const pool = nodes.filter(node => manualBindingKey(node, mode) === key);
    if (pool.length < group.length) {
      issues.push(mode === "topology" ? { kind: "role-removed", nodeIds: group.map(p => p.referenceNode.id) }
        : { kind: "excess", nodeIds: group.map(p => p.referenceNode.id), excessCount: group.length - pool.length });
    }
    const remaining = [...pool];
    // 批量保留有明确身份的实例，较早出现的兼容职责不能消耗后续位置的精确匹配。
    if (offset === 0) for (const placement of group) {
      const exact = remaining.findIndex(node => node.id === placement.referenceNode.id
        && node.definitionId === placement.referenceNode.definitionId && (mode === "device" || node.recipeId === placement.referenceNode.recipeId));
      if (exact >= 0) assignments.set(placement.referenceNode.id, remaining.splice(exact, 1)[0]!);
    }
    for (const placement of group) {
      if (assignments.has(placement.referenceNode.id) || !remaining.length) continue;
      // AI-REMOVED 2026-11-30:
      // Reason: 逐个处理时较早的兼容位置可抢后续位置的精确实例。
      // Trigger: 同类预摆设备与晚生成职责混合。
      // Evidence: 精确匹配原本只查当前剩余池。Replacement: 上方全组精确匹配。
      // Risk: 冷构造兼容身份分配顺序变化。Human Review: Required。
      // Original code:
      // if (!remaining.length) break;
      // const previous = remaining.findIndex(node => node.id === placement.referenceNode.id);
      // const index = offset === 0 && previous >= 0 ? previous : Math.abs(offset) % remaining.length;
      const index = Math.abs(offset) % remaining.length;
      const node = remaining.splice(index, 1)[0]!;
      if (node.definitionId !== placement.referenceNode.definitionId || mode !== "device" && node.recipeId !== placement.referenceNode.recipeId) {
        issues.push({ kind: "incompatible", nodeIds: [placement.referenceNode.id] });
      } else assignments.set(placement.referenceNode.id, node);
    }
  }
  return { assignments, issues };
}

