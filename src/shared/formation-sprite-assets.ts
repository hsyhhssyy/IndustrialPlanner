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
  transition: FormationClip;
  resumeIdleMs: number;
}

export interface FormationSpriteManifest {
  schemaVersion: 1;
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
