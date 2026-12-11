export type FormationAssetKey = 'ming' | 'hui' | 'heng';
export type FormationMarkerDirection = 'north' | 'east' | 'south' | 'west';
export type FormationRect = [number, number, number, number];
export type FormationMarkerPlacements = Record<FormationMarkerDirection, FormationRect>;

export interface FormationClip {
  pages: string[];
  /** 顺序为图页索引、物理像素矩形 x/y/width/height、持续毫秒。 */
  frames: [number, number, number, number, number, number][];
}

export interface FormationSpriteProfile {
  levels: number;
  fullAtLevel: number | null;
  static: string;
  fullBody: string | null;
  fullFrameOverlay: string | null;
  levelBacking: string;
  deviceMarker: string;
  placementsByLevel: Record<string, FormationMarkerPlacements>;
  idle: FormationClip;
  // AI-REMOVED 2026-12-11:
  // Reason: 源专题将结算素材拆为物品上下层。
  // Trigger: 接入阵列专题 v6 的 itemLayers。
  // Evidence: 专题明确提供下方 idle 帧索引和上方独立图集。
  // Replacement: itemLayers.belowItems 和 itemLayers.aboveItems。
  // Risk: 新清单需要配套播放器。
  // Human Review: Required
  //
  // Original code:
  // transition: FormationClip;
  itemLayers: {
    /** 按上层帧顺序排列的 idle 帧索引，从 0 开始。 */
    belowItems: number[];
    aboveItems: FormationClip;
  };
  resumeIdleMs: number;
}

export interface FormationSpriteManifest {
  schemaVersion: 2;
  canvasCells: [number, number];
  regionRectCells: FormationRect;
  levelBackingRectCells: FormationRect;
  levelText: {
    centerCells: [number, number];
    fontSizeCells: number;
    maxWidthCells: number;
    color: string;
    fontFamily: string;
  };
  profiles: Record<FormationAssetKey, FormationSpriteProfile>;
}
