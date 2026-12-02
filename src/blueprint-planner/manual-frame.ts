import { assertPlannerManualDimensionCompatibility } from "@/shared/planner-dimension-limits";
import type { BlueprintPlannerManualLayout, BlueprintPlannerManualTransform, BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { GridRotation } from "@/domain/shared/grid";
import { assertManualBoundaryPositionReady, getManualBoundaryPosition } from "@/shared/geometry/manual-boundary-position";
import { manualLayoutRotationCandidates, resolveManualFixedGroupRotation, transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
import { resolveEntityGridRect } from "@/shared/geometry/power-range";
import { isPlannerManualBoundaryDevice, manualBoundarySides, manualBusEdge } from "@/shared/planner-manual-devices";
import { PlannerCandidateError, PlannerOutlineInfeasibleError, type PlannerNetwork } from "./model";
import { EDGES, getPlannerPorts, opposite, ROTATIONS } from "./geometry";
import { matchesPlannerDimensionConstraint, resolvePlannerDimensionConstraint } from "@/shared/planner-dimension-limits";

export function manualFrameBounds(registry: RegistryContract, manual: BlueprintPlannerManualLayout, rotation: GridRotation) {
  const rects = manual.placements.map(placement => {
    const definition = registry.queries.findEntityDefinition(placement.referenceNode.definitionId)!;
    const pose = transformManualPlacement(placement, definition, { rotation, translation: { x: 0, y: 0 } });
    return resolveEntityGridRect({ definition, entity: { ...pose, id: placement.referenceNode.id,
      definitionId: definition.id, config: {}, tags: [] } });
  });
  const x = rects.length ? Math.min(...rects.map(rect => rect.x)) : 0;
  const y = rects.length ? Math.min(...rects.map(rect => rect.y)) : 0;
  const width = rects.length ? Math.max(...rects.map(rect => rect.x - x + rect.width)) : 0;
  const height = rects.length ? Math.max(...rects.map(rect => rect.y - y + rect.height)) : 0;
  if (![x, y, width, height].every(Number.isSafeInteger)) throw new RangeError("人工布局跨度超出安全坐标范围。");
  return { x, y, width, height };
}

// AI-REMOVED 2026-11-29:
// Reason: 刚体占地只参与实际摆位，外框目录由自动规划统一生成。
// Trigger: 用户要求已有设备的摆位不改变尺寸、分片及预算。
// Evidence: 候选自行派生外框时仍按组跨度筛选尺寸。
// Replacement: configureManualFrame 和 manualFrameTranslationRange 在实际外框中计算合法姿态。
// Risk: Low。Human Review: Required。
// Original code:
// /** 调度保留整个设备群的可行跨度，不能将两个旋转方向分别取最小值当成可行矩形。 */
// export function manualFrameSpans(registry: RegistryContract, manual?: BlueprintPlannerManualLayout) {
//   if (!manual?.enabled || !manual.placements.length) return undefined;
//   const { width, height } = manualFrameBounds(registry, manual, manualLayoutRotationCandidates(manual)[0]!);
//   return manual.orientation === "free" && width !== height ? [{ width, height }, { width: height, height: width }] : [{ width, height }];
// }

/** 在候选盒内选整体位姿；续算保持整体朝向，只在缩盒时必要地平移。 */
// AI-CORRECTION 2026-11-29：缩盒优先保留朝向，原朝向已无合法平移时尝试其他允许朝向。
// AI-CORRECTION 2026-11-29：没有预摆设备时只应用外框规则，不再建立虚拟组变换。
export function configureManualFrame(registry: RegistryContract, network: PlannerNetwork,
  outline?: { readonly width: number; readonly height: number; readonly warehouseSide?: number; readonly baseSide?: number }, variant = 0, preserve = false): void {
  const manual = network.request.manualLayout;
  if (!manual?.enabled || network.preparingManual) return;
  assertManualBoundaryPositionReady(manual);
  assertPlannerManualDimensionCompatibility(network.request);
  if (!manual.placements.length) { network.manualTransform = undefined; return; }
  const previous = network.manualTransform;
  // AI-REMOVED 2026-11-21: Reason: 草稿方向不再旋转布局外框；fixed只执行inverse r，自由旧r不约束搜索。
  // Trigger: REQ051固定布局底边南向。Replacement: 下方统一rotation candidates。Risk: 旧seed必须按算法版本重验。Human Review: Required。
  // Original code:
  //   const rotations: GridRotation[] = preserve && previous ? [previous.rotation] : manual.orientation === "fixed" ? [0]
  //     : [0, 1, 2, 3].map(index => ((index + variant) % 4 * 90) as GridRotation);
  //   const limits = resolvePlannerDimensionConstraint(registry, network.request);
  //   const choice = rotations.map(rotation => ({ rotation, bounds: manualFrameBounds(registry, manual, rotation) }))
  //     .flatMap(choice => {
  //       const boundaryRotations: GridRotation[] = preserve && network.manualBoundaryRotation !== undefined ? [network.manualBoundaryRotation]
  //         : manual.boundary.rotation !== null ? [((choice.rotation + manual.boundary.rotation) % 360) as GridRotation]
  //           : [0, 1, 2, 3].map(index => ((choice.rotation + (Math.floor(variant / 4) + index) * 90) % 360) as GridRotation);
  //       return boundaryRotations.map(boundaryRotation => ({ ...choice, boundaryRotation,
  //         anchor: manualBoundaryAnchor(registry, network, choice.rotation, boundaryRotation, outline) }));
  //     })
  // AI-REMOVED 2026-11-29:
  // Reason: 同一个候选编号分别哈希两个轴，无法遍历所有合法位姿。
  // Trigger: 两轴各余一格时可重复命中同一对角线。
  // Evidence: 原 x/y 使用相同乘数，模 2 时只保留固定奇偶关系。
  // Replacement: 下方按有效旋转分段，每段用混合进位覆盖两个轴。
  // Risk: 预摆设备组的初排搜索顺序变化。
  // Human Review: Required
  // Original code:
  //   const rotations = preserve && previous ? [previous.rotation] : manualLayoutRotationCandidates(manual, variant);
  //   const limits = resolvePlannerDimensionConstraint(registry, network.request);
  //   const choice = rotations.map(rotation => ({ rotation, bounds: manualFrameBounds(registry, manual, rotation),
  //     boundaryRotation: 0 as GridRotation, anchor: manualBoundaryAnchor(registry, network, rotation, 0, outline) }))
  //     .find(({ bounds, anchor, boundaryRotation }) => anchor !== null && (!outline || bounds.width <= outline.width && bounds.height <= outline.height
  //       && matchesPlannerDimensionConstraint(limits, outline.width, outline.height, (2 + boundaryRotation / 90) % 4)
  //   // AI-REMOVED 2026-11-21: Reason: 存取线物理方向独立于固定世界底边。Trigger: REQ051。Evidence: 用户批准 busEdges。Replacement: 下方独立映射校验。Risk: Low。Human Review: Required。
  //   // Original code:
  //   //       && (outline.warehouseSide === undefined || outline.warehouseSide === (2 + boundaryRotation / 90) % 4)
  //       && (outline.warehouseSide === undefined || !!(manualWarehouseMask(network) & 1 << outline.warehouseSide))
  //       && (outline.baseSide === undefined || outline.baseSide === (2 + boundaryRotation / 90) % 4)
  //       && (!manual.placements.length || (anchor.x === undefined || anchor.x >= -bounds.x && anchor.x <= outline.width - bounds.width - bounds.x)
  //       && (anchor.y === undefined || anchor.y >= -bounds.y && anchor.y <= outline.height - bounds.height - bounds.y))));
  //   if (!choice) throw new PlannerCandidateError("人工设备群无法放入当前候选尺寸。");
  //   const { rotation, bounds } = choice;
  //   const slackX = (outline?.width ?? bounds.width) - bounds.width;
  //   const slackY = (outline?.height ?? bounds.height) - bounds.height;
  //   const offset = (slack: number, axis: number) => variant % 3 === 0 ? Math.floor(slack / 2)
  //     : (Math.imul(variant + axis, 2654435761) >>> 0) % (slack + 1);
  //   const translation = {
  //     x: choice.anchor!.x ?? (preserve && previous ? Math.max(-bounds.x, Math.min(slackX - bounds.x, previous.translation.x)) : offset(slackX, 1) - bounds.x),
  //     y: choice.anchor!.y ?? (preserve && previous ? Math.max(-bounds.y, Math.min(slackY - bounds.y, previous.translation.y)) : offset(slackY, 7) - bounds.y),
  //   };
  //   if (![translation.x, translation.y].every(Number.isSafeInteger)) throw new Error("人工布局变换超出安全坐标范围。");
  //   network.manualTransform = { rotation, translation };
  //   if (!preserve || network.manualBoundaryRotation === undefined) {
  //     network.manualBoundaryRotation = choice.boundaryRotation;
  //   }
  // }
  //
  // /** 固定存取口和普通设备使用同一刚体变换，贴边约束只收紧整体平移的自由度。 */
  // function manualBoundaryAnchor(registry: RegistryContract, network: PlannerNetwork, rotation: GridRotation,
  //   boundaryRotation: GridRotation, outline?: { readonly width: number; readonly height: number }): { x?: number; y?: number } | null {
  //   const anchor: { x?: number; y?: number } = {};
  //   if (!outline) return anchor;
  //   const position = getManualBoundaryPosition(network.request.manualLayout);
  //   if (position) {
  //     const rect = projectManualBoundaryRect({ x: 0, y: 0, ...outline }, boundaryRotation);
  //     if (position.left !== null && position.right !== null && rect.width !== position.right - position.left) return null;
  //     if (position.top != null && position.base !== null && rect.height !== position.base - position.top) return null;
  //     const local = { x: position.left !== null ? rect.x - position.left
  //       : position.right !== null ? rect.x + rect.width - position.right : 0,
  //       y: position.base !== null ? rect.y + rect.height - position.base : position.top != null ? rect.y - position.top : 0 };
  //     const shift = rotateManualPoint(local, boundaryRotation);
  //     if (position.left !== null || position.right !== null || boundaryRotation % 180 !== 0) anchor.x = shift.x;
  //     if (position.base !== null || position.top != null) anchor.y = shift.y;
  //   }
  if (outline && (outline.baseSide !== undefined && outline.baseSide !== 2
    || !matchesPlannerDimensionConstraint(resolvePlannerDimensionConstraint(registry, network.request), outline.width, outline.height, 2)
    || !matchesManualPositionOutline(manualPositionOutlineConstraint(registry, manual), outline)
    || outline.warehouseSide !== undefined && (manualWarehouseMask(network) & 1 << outline.warehouseSide) === 0)) {
    throw new PlannerCandidateError("候选尺寸或存取线方向不满足高级约束。");
  }
  const ranges = manualLayoutRotationCandidates(manual).flatMap(rotation => {
    const range = manualFrameTranslationRange(registry, network, rotation, outline);
    return range ? [{ rotation, ...range, width: range.maxX - range.minX + 1, height: range.maxY - range.minY + 1 }] : [];
  });
  const count = ranges.reduce((sum, range) => sum + range.width * range.height, 0);
  if (!count) {
    const message = "预摆设备组无法放入当前候选尺寸。";
    throw outline ? new PlannerOutlineInfeasibleError(message) : new PlannerCandidateError(message);
  }
  const retained = preserve && previous && ranges.find(range => range.rotation === previous.rotation);
  if (retained && previous) {
    const { minX, minY, width, height, rotation } = retained;
    network.manualTransform = { rotation, translation: {
      x: Math.max(minX, Math.min(minX + width - 1, previous.translation.x)),
      y: Math.max(minY, Math.min(minY + height - 1, previous.translation.y)),
    } };
    return;
  }
  let index = variant % count;
  for (const range of ranges) {
    const { rotation, minX, minY, width, height } = range;
    if (index >= width * height) { index -= width * height; continue; }
    const translation = {
      x: minX + (index % width + Math.floor((width - 1) / 2)) % width,
      y: minY + (Math.floor(index / width) + Math.floor((height - 1) / 2)) % height,
    };
    if (![translation.x, translation.y].every(Number.isSafeInteger)) throw new Error("人工布局变换超出安全坐标范围。");
    network.manualTransform = { rotation, translation };
    return;
  }
}

/** 冷初排和整组移动共享可表示的平移范围。 */
export function manualFrameTranslationRange(registry: RegistryContract, network: PlannerNetwork, rotation: GridRotation,
  outline?: { readonly width: number; readonly height: number; readonly warehouseSide?: number }) {
  let bounds: ReturnType<typeof manualFrameBounds>;
  let anchor: ReturnType<typeof manualFrameAnchor>;
  try {
    bounds = manualFrameBounds(registry, network.request.manualLayout!, rotation);
    anchor = manualFrameAnchor(registry, network, rotation, outline);
  } catch (error) {
    // 旋转后在安全原点以外的负占地无法通过任何可表示平移进入候选框。
    if (error instanceof RangeError) return null;
    throw error;
  }
  if (!anchor) return null;
  const safe = Number.MAX_SAFE_INTEGER;
  const minX = Math.max(-safe, -bounds.x, anchor.x ?? -Infinity);
  const minY = Math.max(-safe, -bounds.y, anchor.y ?? -Infinity);
  const maxX = Math.min(safe, (outline?.width ?? bounds.width) - bounds.width - bounds.x, anchor.x ?? Infinity);
  const maxY = Math.min(safe, (outline?.height ?? bounds.height) - bounds.height - bounds.y, anchor.y ?? Infinity);
  return minX <= maxX && minY <= maxY ? { minX, minY, maxX, maxY } : null;
}

/** 固定存取口和普通设备使用同一刚体变换，贴边约束只收紧整体平移的自由度。 */
export function manualFrameAnchor(registry: RegistryContract, network: PlannerNetwork, rotation: GridRotation,
  outline?: { readonly width: number; readonly height: number; readonly warehouseSide?: number }): { x?: number; y?: number } | null {
  const anchor: { x?: number; y?: number } = {};
  if (!outline) return anchor;
  const position = getManualBoundaryPosition(network.request.manualLayout);
  if (position) {
    if (position.left !== null) anchor.x = -position.left;
    else if (position.right !== null) anchor.x = outline.width - position.right;
    if (position.top != null) anchor.y = -position.top;
    else if (position.base !== null) anchor.y = outline.height - position.base;
  }
  const manual = network.request.manualLayout!;
  const allowed = manualWarehouseMask(network);
  for (const placement of manual.placements) {
    const definition = registry.queries.findEntityDefinition(placement.referenceNode.definitionId)!;
    if (!isPlannerManualBoundaryDevice(definition)) continue;
    const pose = transformManualPlacement(placement, definition, { rotation, translation: { x: 0, y: 0 } });
    const entity = { ...pose, id: placement.referenceNode.id, definitionId: definition.id, config: {}, tags: [] };
    const direction = definition.id === "loader_1" ? "input" : "output";
    const port = getPlannerPorts(registry, entity, definition, direction)[0];
    if (!port) return null;
    const side = EDGES.indexOf(opposite(port.edge));
    const assignment = manual.boundary.assignments.find(entry => entry.referenceNode.id === placement.referenceNode.id);
    if (!(allowed & 1 << side) || outline.warehouseSide !== undefined && outline.warehouseSide !== side
      || assignment && manualWarehouseSide(network, assignment.side) !== side) return null;
    const rect = resolveEntityGridRect({ entity, definition });
    const axis = side % 2 === 0 ? "y" : "x";
    const value = side === 0 ? -rect.y : side === 1 ? outline.width - rect.x - rect.width
      : side === 2 ? outline.height - rect.y - rect.height : -rect.x;
    if (anchor[axis] !== undefined && anchor[axis] !== value) return null;
    anchor[axis] = value;
  }
  return anchor;
}

export function hasManualWarehouseEdges(request: BlueprintPlannerRequest): boolean {
  const manual = request.manualLayout;
  if (!manual?.enabled) return false;
  const shape = request.options.warehouseBus;
  // 普通生产的直线存取线只有南边，显式选南沿用同一搜索与种子身份。
  if (!request.blueprintSource && shape === "straight") return manual.boundary.busEdges?.base !== undefined && manual.boundary.busEdges.base !== "bottom";
  return manualBoundarySides(shape).some(side => manual.boundary.busEdges?.[side] !== undefined);
}

export function manualWarehouseMask(network: Pick<PlannerNetwork, "request">): number {
  // AI-CORRECTION 2026-11-21：自动模式同样在生成端限制合法布局面，不能等最终combinations才拒绝。
  // AI-CORRECTION 2026-11-29：仅显式物理边覆盖普通边集合；高级开关和纯摆位不会改变可用边。
  if (!hasManualWarehouseEdges(network.request)) return network.request.blueprintSource ? 15
    : network.request.options.warehouseBus === "straight" ? 1 << 2 : (1 << 1) | (1 << 2) | (1 << 3);
  // AI-REMOVED 2026-11-21: Reason: 物理边映射不依赖设备群旋转状态。Trigger: REQ051。Evidence: busEdges 独立契约。Replacement: manualWarehouseSide。Risk: Low。Human Review: Required。
  // Original code:
  // if (network.manualBoundaryRotation === undefined) throw new Error("人工布局缺少存取线方向。");
  return manualBoundarySides(network.request.options.warehouseBus).reduce((mask, side) => mask | 1 << manualWarehouseSide(network, side), 0);
}

export function manualWarehouseSide(network: Pick<PlannerNetwork, "request">, side: "base" | "left" | "right"): number {
  // AI-REMOVED 2026-11-21: Reason: 存取线独立配置物理边。Trigger: REQ051。Evidence: 用户批准 busEdges。Replacement: 下方共享映射。Risk: Low。Human Review: Required。
  // Original code:
  // return (({ base: 2, left: 3, right: 1 })[side] + network.manualBoundaryRotation! / 90) % 4;
  return ["top", "right", "bottom", "left"].indexOf(manualBusEdge(network.request.options.warehouseBus, network.request.manualLayout?.boundary.busEdges, side));
}

export function assertManualTransform(manual: BlueprintPlannerManualLayout, transform: BlueprintPlannerManualTransform | undefined): asserts transform is BlueprintPlannerManualTransform {
  if (!transform || ![0, 90, 180, 270].includes(transform.rotation)
    || manual.orientation === "fixed" && transform.rotation !== resolveManualFixedGroupRotation(manual.boundary.rotation)
    || !Number.isSafeInteger(transform.translation?.x) || !Number.isSafeInteger(transform.translation?.y)) {
    throw new Error("人工布局结果缺少合法的整体变换。");
  }
}

/** 对真实候选框复核锁定线；交付原点和草稿整体平移必须共同参与。 */
export function assertManualFrameOutline(manual: BlueprintPlannerManualLayout | undefined,
  transform: BlueprintPlannerManualTransform | undefined, outline: { readonly width: number; readonly height: number },
  origin = { x: 0, y: 0 }): void {
  assertManualBoundaryPositionReady(manual);
  const position = getManualBoundaryPosition(manual);
  if (!position) return;
  if (![outline.width, outline.height].every(value => Number.isSafeInteger(value) && value > 0 && value <= 70)
    || ![origin.x, origin.y].every(Number.isSafeInteger)) throw new PlannerCandidateError("人工定位候选外框无效。");
  if (!matchesManualPositionOutline(manualPositionOutlineConstraint(undefined, manual), outline)) {
    throw new PlannerCandidateError("候选边界未保持人工精确定位。");
  }
  if (!manual!.placements.length) return;
  assertManualTransform(manual!, transform);
  // 草稿已由inverse r进入边界局部坐标；这里不得再旋转交付外框。
  const rect = { x: origin.x - transform.translation.x, y: origin.y - transform.translation.y, ...outline };
  if (position.base !== null && rect.y + rect.height !== position.base
    || position.top != null && rect.y !== position.top
    || position.left !== null && rect.x !== position.left
    || position.right !== null && rect.x + rect.width !== position.right) {
    throw new PlannerCandidateError("候选边界未保持人工精确定位。");
  }
}

export interface ManualPositionOutlineConstraint {
  readonly rotation: GridRotation;
  readonly minimumWidth: number;
  readonly minimumHeight: number;
  readonly exactWidth?: number;
  readonly exactHeight?: number;
}

// AI-REMOVED 2026-11-29:
// Reason: 公共边长约束只由相对两条显式格线确定；设备占地及相对锁边由候选的组位姿判断。
// Trigger: 高级约束与摆位输入分离。
// Evidence: 初始设备位置对公共尺寸枚举不构成下界。
// Replacement: 下方从定位直接计算精确宽高。
// Risk: 更宽的公共尺寸列表可能包含无法容纳本组的尺寸。
// Human Review: Required
// Original code:
// /** 无设备也保留定位；有设备时，下界包含设备与固定格线之间的留白。 */
// export function manualPositionOutlineConstraint(registry: RegistryContract, manual?: BlueprintPlannerManualLayout): ManualPositionOutlineConstraint | undefined {
//   assertManualBoundaryPositionReady(manual);
//   const position = getManualBoundaryPosition(manual);
//   if (!position) return undefined;
//   const bounds = manualFrameBounds(registry, manual!, 0);
//   const projected = projectManualBoundaryRect(bounds, manual!.boundary.rotation ?? 0);
//   const exactWidth = position.left !== null && position.right !== null ? position.right - position.left : undefined;
//   const width = manual!.placements.length ? position.left !== null ? projected.x + projected.width - position.left
//     : position.right !== null ? position.right - projected.x : projected.width : 1;
//   const exactHeight = position.top != null && position.base !== null ? position.base - position.top : undefined;
//   const height = manual!.placements.length ? position.base !== null ? position.base - projected.y
//     : position.top != null ? projected.y + projected.height - position.top : projected.height : 1;
//   return { rotation: 0, minimumWidth: Math.max(1, exactWidth ?? width), minimumHeight: Math.max(1, exactHeight ?? height),
//     ...(exactHeight === undefined ? {} : { exactHeight }),
//     ...(exactWidth === undefined ? {} : { exactWidth }) };
// }
export function manualPositionOutlineConstraint(_registry: RegistryContract | undefined, manual?: BlueprintPlannerManualLayout): ManualPositionOutlineConstraint | undefined {
  assertManualBoundaryPositionReady(manual);
  const position = getManualBoundaryPosition(manual);
  if (!position) return undefined;
  const exactWidth = position.left !== null && position.right !== null ? position.right - position.left : undefined;
  const exactHeight = position.top != null && position.base !== null ? position.base - position.top : undefined;
  if (exactWidth === undefined && exactHeight === undefined) return undefined;
  return { rotation: 0, minimumWidth: exactWidth ?? 1, minimumHeight: exactHeight ?? 1,
    ...(exactHeight === undefined ? {} : { exactHeight }),
    ...(exactWidth === undefined ? {} : { exactWidth }) };
}

export function matchesManualPositionOutline(constraint: ManualPositionOutlineConstraint | undefined, outline: { readonly width: number; readonly height: number }): boolean {
  if (!constraint) return true;
  const width = constraint.rotation % 180 ? outline.height : outline.width;
  const height = constraint.rotation % 180 ? outline.width : outline.height;
  return width >= constraint.minimumWidth && height >= constraint.minimumHeight
    && (constraint.exactWidth === undefined || width === constraint.exactWidth)
    && (constraint.exactHeight === undefined || height === constraint.exactHeight);
}

/** 已明确属于同一边的存取口占地不可重叠，其切向长度之和是必要下界，不是布线可行性证明。 */
export function manualBoundaryMinimumLengths(registry: RegistryContract, manual?: BlueprintPlannerManualLayout, shape: "straight" | "corner" | "u-shaped" = "u-shaped") {
  if (!manual?.enabled || !manual.boundary.assignments.length) return undefined;
  const minimum = [0, 0, 0, 0];
  for (const assignment of manual.boundary.assignments) {
    const definition = registry.queries.findEntityDefinition(assignment.referenceNode.definitionId)!;
    // AI-REMOVED 2026-11-21: Reason: 必要长度按实际物理边累计。Trigger: REQ051直线四向。Evidence: 世界尺寸固定。Replacement: 下方映射。Risk: Low。Human Review: Required。
    // Original code:
    // const side = ({ base: 2, left: 3, right: 1 })[assignment.side];
    const side = ["top", "right", "bottom", "left"].indexOf(manualBusEdge(shape, manual.boundary.busEdges, assignment.side));
    let length = Infinity;
    for (const rotation of ROTATIONS) {
      const entity = { id: assignment.referenceNode.id, definitionId: definition.id,
        position: { x: 0, y: 0 }, rotation, config: {}, tags: [] };
      const direction = definition.id === "loader_1" ? "input" : "output";
      const port = getPlannerPorts(registry, entity, definition, direction)[0];
      if (!port || EDGES.indexOf(opposite(port.edge)) !== side) continue;
      const rect = resolveEntityGridRect({ entity, definition });
      length = Math.min(length, side % 2 === 0 ? rect.width : rect.height);
    }
    // 不认识口几何时不能凭猜测剪枝，仍交给正式边界处理。
    // AI-REMOVED 2026-11-21: Reason: 返回世界横纵边下界，避免把竖向直线当作横向底边。Trigger: REQ051。Evidence: host boundaryFits。Replacement: 下方物理轴累计。Risk: Low。Human Review: Required。
    // Original code:
    // if (Number.isFinite(length)) minimum[assignment.side] += length;
    if (Number.isFinite(length)) minimum[side] = minimum[side]! + length;
  }
  return { width: Math.max(minimum[0]!, minimum[2]!), height: Math.max(minimum[1]!, minimum[3]!) };
}

/** 调度与检查点共用物理存取边集合，自动生产保持既有南边。 */
export function plannerWarehouseSides(request: BlueprintPlannerRequest): readonly number[] | undefined {
  if (request.blueprintSource) return undefined;
  if (!hasManualWarehouseEdges(request)) return [2];
  return manualBoundarySides(request.options.warehouseBus).map(role =>
    ["top", "right", "bottom", "left"].indexOf(manualBusEdge(request.options.warehouseBus, request.manualLayout?.boundary.busEdges, role)));
}
