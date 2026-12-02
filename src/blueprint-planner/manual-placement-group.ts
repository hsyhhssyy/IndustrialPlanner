import type { BlueprintPlannerManualPlacement, BlueprintPlannerManualTransform } from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { GridPoint, GridRotation } from "@/domain/shared/grid";
import { manualLayoutRotationCandidates, transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
import { resolveEntityGridRect } from "@/shared/geometry/power-range";
import { ROTATIONS } from "./geometry";
// AI-REMOVED 2026-11-29: Reason: 冷初排和移动的平移范围共用一个裁判。Trigger: 极值合法姿态丢失。
// Evidence: 原模块各自计算并裁剪 translation。Replacement: manualFrameTranslationRange。Risk: Low。Human Review: Required。
// Original code: import { manualFrameAnchor } from "./manual-frame";
import { manualFrameTranslationRange } from "./manual-frame";
import type { PlannerNode, PlannerNetwork } from "./model";

type Pose = GridPoint & { readonly rotation: GridRotation };

interface GroupMember {
  readonly index: number;
  readonly node: PlannerNode;
  readonly source: BlueprintPlannerManualPlacement;
}

interface GroupDomain {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

interface GroupFrame {
  readonly origin: GridPoint;
  readonly offsets: ReadonlyMap<number, Pose>;
  readonly domain?: GroupDomain;
}

/** 草稿位姿是唯一几何来源。组根使用旋转后真实占地的左上角，便于与整数格布局后端共享。 */
export class ManualPlacementGroup {
  readonly indices: readonly number[];
  readonly rotations: readonly GridRotation[];
  readonly movable: boolean;
  private readonly frames: GroupFrame[];

  static create(registry: RegistryContract, network: PlannerNetwork,
    outline: { readonly width: number; readonly height: number; readonly warehouseSide?: number },
    fixedIds: ReadonlySet<string> = new Set()): ManualPlacementGroup | undefined {
    const manual = network.request.manualLayout;
    if (network.request.blueprintSource || network.preparingManual || !manual?.enabled || !manual.placements.length || !network.manualTransform) return;
    const sources = new Map(manual.placements.map(source => [source.referenceNode.id, source]));
    const members = network.nodes.flatMap((node, index) => {
      const source = node.manualPlacement && sources.get(node.manualPlacement.referenceNode.id);
      return source ? [{ node, index, source }] : [];
    });
    // 分区子网可能只拥有部分成员。完整组只由拥有全部成员的布局空间处理。
    if (members.length !== sources.size || new Set(members.map(member => member.source.referenceNode.id)).size !== sources.size) return;
    return new ManualPlacementGroup(registry, network, outline, members, fixedIds);
  }

  private constructor(registry: RegistryContract, private readonly network: PlannerNetwork,
    outline: { readonly width: number; readonly height: number; readonly warehouseSide?: number },
    private readonly members: readonly GroupMember[], fixedIds: ReadonlySet<string>) {
    this.indices = members.map(member => member.index);
    const allowed = manualLayoutRotationCandidates(network.request.manualLayout!);
    this.frames = ROTATIONS.map(rotation => {
      const range = allowed.includes(rotation) ? manualFrameTranslationRange(registry, network, rotation, outline) : null;
      if (!range) return { origin: { x: 0, y: 0 }, offsets: new Map(members.map(({ index, source }) => [index,
        { x: 0, y: 0, rotation: ((source.rotation + rotation) % 360) as GridRotation }])) };
      const placed = members.map(({ index, node, source }) => {
        const placement = transformManualPlacement(source, node.definition, { rotation, translation: { x: 0, y: 0 } });
        const rect = resolveEntityGridRect({ definition: node.definition, entity: { ...node.entity, ...placement } });
        return { index, rect, rotation: placement.rotation };
      });
      const x = Math.min(...placed.map(({ rect }) => rect.x));
      const y = Math.min(...placed.map(({ rect }) => rect.y));
      // AI-REMOVED 2026-11-29:
      // Reason: 设备组初排与移动需要使用相同安全整数平移域。
      // Trigger: 极限草稿只剩一格可表示平移时，冷初排与移动必须一致。
      // Evidence: 原移动域单独裁剪，且在极大格线上计算绝对右边界会有精度损失。
      // Replacement: 上方共享平移域，下面转换成框内的组根坐标。
      // Risk: Low。Human Review: Required。
      // Original code:
      //       const right = Math.max(...placed.map(({ rect }) => rect.x + rect.width));
      //       const bottom = Math.max(...placed.map(({ rect }) => rect.y + rect.height));
      //       const offsets = new Map(placed.map(member => [member.index,
      //         { x: member.rect.x - x, y: member.rect.y - y, rotation: member.rotation }]));
      //       const anchor = allowed.includes(rotation) ? manualFrameAnchor(registry, network, rotation, outline) : null;
      //       const width = right - x, height = bottom - y;
      //       if (anchor === null || width > outline.width || height > outline.height) return { origin: { x, y }, offsets };
      //       const anchorX = anchor.x === undefined ? undefined : anchor.x + x;
      //       const anchorY = anchor.y === undefined ? undefined : anchor.y + y;
      //       const safe = Number.MAX_SAFE_INTEGER;
      //       const minX = Math.max(0, anchorX ?? 0, x - safe), minY = Math.max(0, anchorY ?? 0, y - safe);
      //       const maxX = Math.min(outline.width - width, anchorX ?? Infinity, x + safe);
      //       const maxY = Math.min(outline.height - height, anchorY ?? Infinity, y + safe);
      //       const domain = minX <= maxX && minY <= maxY ? { minX, minY, maxX, maxY } : undefined;
      //       return { origin: { x, y }, offsets, domain };
      const offsets = new Map(placed.map(member => [member.index,
        { x: member.rect.x - x, y: member.rect.y - y, rotation: member.rotation }]));
      const domain = { minX: range.minX + x, minY: range.minY + y, maxX: range.maxX + x, maxY: range.maxY + y };
      return { origin: { x, y }, offsets, domain };
    });
    this.rotations = ROTATIONS.filter(rotation => this.domain(rotation));
    this.movable = !members.some(member => fixedIds.has(member.node.entity.id)) && (this.rotations.length > 1
      || this.rotations.some(rotation => {
        const { minX, minY, maxX, maxY } = this.domain(rotation)!;
        return minX !== maxX || minY !== maxY;
      }));
  }

  has(index: number): boolean { return this.frames[0]!.offsets.has(index); }
  domain(rotation: GridRotation): GroupDomain | undefined { return this.frames[rotation / 90]!.domain; }
  offset(index: number, rotation: GridRotation): Pose { return this.frames[rotation / 90]!.offsets.get(index)!; }

  read(poses: readonly Pose[]): Pose {
    const first = this.members[0]!, pose = poses[first.index]!;
    const rotation = ((pose.rotation - first.source.rotation + 360) % 360) as GridRotation;
    const offset = this.offset(first.index, rotation);
    return { x: pose.x - offset.x, y: pose.y - offset.y, rotation };
  }

  contains(poses: readonly Pose[]): boolean {
    const root = this.read(poses), domain = this.domain(root.rotation);
    return domain !== undefined && root.x >= domain.minX && root.x <= domain.maxX && root.y >= domain.minY && root.y <= domain.maxY
      && this.indices.every(index => {
        const offset = this.offset(index, root.rotation), pose = poses[index]!;
        return pose.x === root.x + offset.x && pose.y === root.y + offset.y && pose.rotation === offset.rotation;
      });
  }

  project(root: Pose): Pose | undefined {
    const domain = this.domain(root.rotation);
    if (!domain) return;
    return { x: Math.max(domain.minX, Math.min(domain.maxX, root.x)),
      y: Math.max(domain.minY, Math.min(domain.maxY, root.y)), rotation: root.rotation };
  }

  apply(poses: Pose[], root: Pose): void {
    for (const index of this.indices) {
      const offset = this.offset(index, root.rotation);
      Object.assign(poses[index]!, { x: root.x + offset.x, y: root.y + offset.y, rotation: offset.rotation });
    }
  }

  publish(poses: readonly Pose[]): void {
    const root = this.read(poses), { origin } = this.frames[root.rotation / 90]!;
    const transform: BlueprintPlannerManualTransform = { rotation: root.rotation,
      translation: { x: root.x - origin.x, y: root.y - origin.y } };
    const placements = this.members.map(({ node, source }) => transformManualPlacement(source, node.definition, transform));
    this.members.forEach(({ node }, index) => { node.manualPlacement = placements[index]!; });
    this.network.manualTransform = transform;
  }
}
