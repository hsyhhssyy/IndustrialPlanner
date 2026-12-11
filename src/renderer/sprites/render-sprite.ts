import { Container } from "pixi.js";
import type { LogisticsMaterialFrameState } from "@/shared/logistics-material";
import type { SceneViewInput } from "@/domain/document/scene-view-input";
import type { AppTheme } from "@/domain/app/types/theme";
// AI-REMOVED 2026-10-13:
// Reason: 统一设备范围声明、几何和交互处理，替代中心正方形专用实现。
// Trigger: 洒水机和定向离体区域支持。
// Evidence: Search-First 确认旧电力、气体各自重复计算范围。
// Replacement: src/renderer/ranges。
// Risk: 保持既有供电与气体规则，需范围回归验证。
// Human Review: Required
// Original code:
// import type { GasInteractionVisualState } from "@/renderer/gas-interaction-visual-state";
// import type { PowerInteractionVisualState } from "@/renderer/power-interaction-visual-state";
import type { RangeInteractionVisualState } from "../ranges";
import type { GridRotation } from "@/shared/geometry/grid"

export type RenderLayerId = keyof RenderLayerMap;

/** 传送带节绘图资源 ID；这是 sprite 协议，不是 registry 分类事实源。 */
export type BeltRenderSpriteId = "belt_straight_1x1" | "belt_turn_cw_1x1" | "belt_turn_ccw_1x1";

/** 管道节绘图资源 ID；这是 sprite 协议，不是 registry 分类事实源。 */
export type PipeRenderSpriteId = "pipe_straight_1x1" | "pipe_turn_cw_1x1" | "pipe_turn_ccw_1x1";

export type RenderSpriteId = BeltRenderSpriteId | PipeRenderSpriteId;

export interface RenderLayerMap {
  background: Container;
  entityLow: Container;
  entity: Container;
  entityHigh: Container;
  logisticsBelt: Container;
  logisticsPipe: Container;
  draft: Container;
  overlay: Container;
  /** 完整场景在首次申请时建立这些位置，离屏实体快照可以省略。 */
  groundProjection?: () => Container;
  blueprintProjection?: () => Container;
  aboveBeltCargo?: () => Container;
}

export interface RenderSpriteLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: GridRotation;
}

export interface RenderSpriteTimeContext {
  nowMs: number;
  deltaMs: number;
}

export interface RenderSpriteSyncVersions {
  readonly document: number;
  readonly viewport: number;
  readonly collections: number;
  readonly presentation: number;
  readonly simulation: number;
}

export interface RenderSpriteSyncContext {
  /** 场景统一维护的物流材质状态；静态图只在快照或拓扑变化时切换。 */
  logisticsMaterials?: LogisticsMaterialFrameState;
  theme: AppTheme;
  input: SceneViewInput;
  time: RenderSpriteTimeContext;
  suppressBelts: boolean;
  suppressPipes: boolean;
// AI-REMOVED 2026-10-13:
// Reason: 统一设备范围声明、几何和交互处理，替代中心正方形专用实现。
// Trigger: 洒水机和定向离体区域支持。
// Evidence: Search-First 确认旧电力、气体各自重复计算范围。
// Replacement: rangeInteractionVisualState。
// Risk: 保持既有供电与气体规则，需范围回归验证。
// Human Review: Required
// Original code:
//   gasInteractionVisualState?: GasInteractionVisualState;
//   powerInteractionVisualState?: PowerInteractionVisualState;
  rangeInteractionVisualState?: RangeInteractionVisualState;
  /**
   * entityId → 该设备已连接的端口键集合("portGroupId:portId")。
   * 仅物流布设模式(activeTool="logistics-placement")下由 orchestrator 构建，其余模式为 null。
   * sprite 在物流模式下据此过滤已连接端口，不显示箭头或叉号。
   */
  logisticsPortOccupancy: ReadonlyMap<string, ReadonlySet<string>> | null;
  /** true 时端口提示由全局 PortOverlayDecoration 统一绘制。 */
  portOverlayManagedGlobally?: boolean;
  /** renderer 内部维护的失效版本；直接调用 sprite 的测试可省略并保持全量同步语义。 */
  versions?: RenderSpriteSyncVersions;
}

export interface RenderSprite {
  attach(layers: RenderLayerMap): void;
  syncLayout(layout: RenderSpriteLayout, context: RenderSpriteSyncContext): void;
  /** 尺寸、朝向与内容未变时，仅更新屏幕平移；由场景验证失效条件。 */
  syncPosition?(layout: RenderSpriteLayout): void;
  /** 异步视觉资源变化后，是否需要由 renderer 使用最新 context 重放完整布局同步。 */
  isVisualSyncInvalidated(): boolean;
  /** 仿真展示快照变化时同步运行时视觉，不重新计算静态布局。 */
  syncRuntime?(layout: RenderSpriteLayout, context: RenderSpriteSyncContext): void;
  /** 每个渲染帧只推进已有动画对象的相位。 */
  syncAnimation?(context: RenderSpriteSyncContext): void;
  setVisible(visible: boolean): void;
  destroy(): void;
}
