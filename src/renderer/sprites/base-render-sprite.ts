import { EntityCollectionType, type EntityCollectionType as EntityCollectionTypeValue } from "@/domain/editor/types/editor-types";
import { LayeredRenderSprite } from "./layered-render-sprite";

import type {
  RenderSprite,
  RenderSpriteLayout,
  RenderSpriteSyncContext,
} from "./render-sprite";

const DEFAULT_COLLECTION_SYNC_ORDER: readonly EntityCollectionTypeValue[] = [
  EntityCollectionType.ghost,
  EntityCollectionType.preview,
  EntityCollectionType.marquee,
  EntityCollectionType.reverseMarquee,
  EntityCollectionType.selection,
];

export abstract class BaseRenderSprite extends LayeredRenderSprite implements RenderSprite {
  private visualStateVersion = 0;
  private syncedVisualStateVersion = 0;
  private positionedLayout: RenderSpriteLayout | null = null;

  protected constructor(
    protected readonly entityId: string,
    diagnosticDefinitionId?: string,
    private readonly invalidateView: () => void = () => {},
  ) {
    // 诊断标签保留实体与定义标识，子 Sprite 验证失效时可沿父链定位所属设备。
    super(`entity.${entityId}.${diagnosticDefinitionId ?? new.target.name}`);
  }

  public syncLayout(layout: RenderSpriteLayout, context: RenderSpriteSyncContext): void {
    this.ensureNotDestroyed();
    this.positionedLayout = layout;
    for (const root of this.getAllRoots()) { root.x = 0; root.y = 0; }
    const syncingVisualStateVersion = this.visualStateVersion;

    this.syncSpriteLayout(layout, context);
    this.resetCollectionOverlay(layout, context);

    this.syncCollectionOverlay(
      this.resolveCurrentCollectionOverlayTypes(context),
      layout,
      context,
    );

    this.afterSyncLayout(layout, context);
    this.syncedVisualStateVersion = syncingVisualStateVersion;
  }

  public isVisualSyncInvalidated(): boolean {
    return this.visualStateVersion !== this.syncedVisualStateVersion;
  }

  public syncPosition(layout: RenderSpriteLayout): void {
    this.ensureNotDestroyed();
    if (this.positionedLayout === null) return;
    // 保留子节点的本地布局和异步资源回调坐标；平移只改变根节点变换。
    for (const root of this.getAllRoots()) {
      root.x = layout.x - this.positionedLayout.x;
      root.y = layout.y - this.positionedLayout.y;
    }
  }

  protected abstract syncSpriteLayout(
    layout: RenderSpriteLayout,
    context: RenderSpriteSyncContext,
  ): void;

  /** 由子类实现，重置 collection overlay（如清空 Graphics、隐藏扫描线等） */
  protected abstract resetCollectionOverlay(
    layout: RenderSpriteLayout,
    context: RenderSpriteSyncContext,
  ): void;

  protected syncCollectionOverlay(
    collectionTypes: readonly EntityCollectionTypeValue[],
    layout: RenderSpriteLayout,
    context: RenderSpriteSyncContext,
  ): void {
    const activeCollectionTypeSet = new Set(collectionTypes);

    if (activeCollectionTypeSet.has(EntityCollectionType.ghost)) {
      this.drawGhostOverlay(layout, context);
    }

    if (activeCollectionTypeSet.has(EntityCollectionType.preview)) {
      this.drawPreviewOverlay(layout, context);
    }

    if (
      activeCollectionTypeSet.has(EntityCollectionType.marquee)
      || (
        activeCollectionTypeSet.has(EntityCollectionType.selection)
        && !activeCollectionTypeSet.has(EntityCollectionType.reverseMarquee)
      )
    ) {
      this.drawSelectionOverlay(layout, context);
    }

    const selectionOverlayAlreadyVisible = activeCollectionTypeSet.has(EntityCollectionType.marquee)
      || (
        activeCollectionTypeSet.has(EntityCollectionType.selection)
        && !activeCollectionTypeSet.has(EntityCollectionType.reverseMarquee)
      );
// AI-REMOVED 2026-10-13:
// Reason: 统一设备范围声明、几何和交互处理，替代中心正方形专用实现。
// Trigger: 洒水机和定向离体区域支持。
// Evidence: Search-First 确认旧电力、气体各自重复计算范围。
// Replacement: rangeInteractionVisualState。
// Risk: 保持既有供电与气体规则，需范围回归验证。
// Human Review: Required
// Original code:
//     if (!selectionOverlayAlreadyVisible
//       && (
//         context.gasInteractionVisualState?.highlightedEntityIds.has(this.entityId) === true
//         || context.powerInteractionVisualState?.highlightedEntityIds.has(this.entityId) === true
//       ))
    if (!selectionOverlayAlreadyVisible
      && context.rangeInteractionVisualState?.highlightedEntityIds.has(this.entityId) === true) {
      this.drawRelatedOverlay(layout, context);
    }
  }

  protected afterSyncLayout(
    layout: RenderSpriteLayout,
    context: RenderSpriteSyncContext,
  ): void {
    void layout;
    void context;
  }

  /** 异步资源改变可绘制状态时，请求 renderer 在下一帧执行完整 syncLayout。 */
  protected invalidateVisualSync(): void {
    if (this.isDestroyed()) {
      return;
    }

    this.visualStateVersion += 1;
    this.invalidateView();
  }

  /** ghost 特效绘制，由子类实现 */
  protected abstract drawGhostOverlay(
    layout: RenderSpriteLayout,
    context: RenderSpriteSyncContext,
  ): void;

  /** preview 特效绘制，由子类实现 */
  protected abstract drawPreviewOverlay(
    layout: RenderSpriteLayout,
    context: RenderSpriteSyncContext,
  ): void;

  /** selection/marquee 特效绘制，由子类实现 */
  protected abstract drawSelectionOverlay(
    layout: RenderSpriteLayout,
    context: RenderSpriteSyncContext,
  ): void;

  /** 供电、气体等交互关系特效；与 selection 分离，避免关联目标获得焦点边框。 */
  protected abstract drawRelatedOverlay(
    layout: RenderSpriteLayout,
    context: RenderSpriteSyncContext,
  ): void;

  protected resolveCollectionSyncOrder(
    context: RenderSpriteSyncContext,
  ): readonly EntityCollectionTypeValue[] {
    void context;
    return DEFAULT_COLLECTION_SYNC_ORDER;
  }

  private resolveCurrentCollectionOverlayTypes(
    context: RenderSpriteSyncContext,
  ): readonly EntityCollectionTypeValue[] {
    return this.resolveCollectionSyncOrder(context).filter((collectionType) =>
      this.isCurrentEntityInCollection(collectionType, context),
    );
  }

  protected isCurrentEntityInCollection(
    collectionType: EntityCollectionTypeValue,
    context: RenderSpriteSyncContext,
  ): boolean {
    const overlay = context.input.overlay.getSnapshot();
    if (collectionType === EntityCollectionType.selection && overlay?.selectedEntityIds.includes(this.entityId)) return true;
    if (collectionType === EntityCollectionType.invalidPlacement && overlay?.invalidEntityIds.includes(this.entityId)) return true;
    return context.input.source.snapshot.getSnapshot().interaction?.collections[collectionType].contains(this.entityId) ?? false;
  }

  protected resolveWorkspaceGridCellPixelSize(context: RenderSpriteSyncContext): number {
    return context.input.camera.state.gridCellPixelSize;
  }
}
