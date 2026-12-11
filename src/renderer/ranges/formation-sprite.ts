import { Sprite, Text, Texture } from "pixi.js";

import type { GridRect, GridRotation } from "@/domain/shared/grid";
import type { FormationClip, FormationMarkerDirection, FormationRect, FormationSpriteManifest, FormationSpriteProfile } from "@/shared/formation-sprite-assets";
import { resolveWorldVectorFromViewportVector } from "@/shared/geometry/viewport-transform";

import { LayeredRenderSprite } from "../sprites";
import type { FormationSpriteInstance } from "./formation-sprite-layer";
import type { FormationTextures } from "./formation-textures";

export const FORMATION_ROOT = "3d-top-view/formations/";
// AKEData 原图的实测边框外沿对齐阵列足印，完整画布保留原图阴影。
const BLUEPRINT_IMAGE_SIZE = 504;
const BLUEPRINT_FRAME = { x: 25, y: 28, size: 450 };
const WORLD_DIRECTIONS = ["up", "right", "down", "left"] as const;
const CORNERS = ["north", "east", "south", "west"] as const;
export type FormationDirection = typeof WORLD_DIRECTIONS[number];

export function resolveFormationMarkerDirection(direction: FormationDirection, rotation: GridRotation = 0): FormationMarkerDirection {
  const quadrant = (WORLD_DIRECTIONS.indexOf(direction) + rotation / 90) % 4;
  return CORNERS[quadrant as 0 | 1 | 2 | 3];
}

export function resolveFormationCanvasRect(rect: GridRect, manifest: FormationSpriteManifest): GridRect {
  const [left, top, width, height] = manifest.regionRectCells;
  const scaleX = rect.width / width;
  const scaleY = rect.height / height;
  return {
    x: rect.x - left * scaleX, y: rect.y - top * scaleY,
    width: manifest.canvasCells[0] * scaleX, height: manifest.canvasCells[1] * scaleY,
  };
}

export function resolveBlueprintFormationCanvasRect(rect: GridRect, displayRotation?: GridRotation): GridRect {
  const padding = (BLUEPRINT_IMAGE_SIZE - BLUEPRINT_FRAME.size) / 2;
  // 边框偏离原图中心，转回世界坐标后才能始终保持阵字正立及边缘对齐。
  const offset = resolveWorldVectorFromViewportVector({
    viewportVector: { x: padding - BLUEPRINT_FRAME.x, y: padding - BLUEPRINT_FRAME.y },
    displayRotation,
  });
  const pixelWidth = rect.width / BLUEPRINT_FRAME.size;
  const pixelHeight = rect.height / BLUEPRINT_FRAME.size;
  return {
    x: rect.x + (offset.x - padding) * pixelWidth,
    y: rect.y + (offset.y - padding) * pixelHeight,
    width: BLUEPRINT_IMAGE_SIZE * pixelWidth,
    height: BLUEPRINT_IMAGE_SIZE * pixelHeight,
  };
}

/** 发布器要求片段非空且每帧引用有效页；遇到缺损的发布文件时给出具体索引。 */
function clipEntry<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined) throw new Error(`Invalid formation clip index ${index} for length ${values.length}`);
  return value;
}

function pageForFrame(clip: FormationClip, frameIndex: number): string {
  return clipEntry(clip.pages, clipEntry(clip.frames, frameIndex)[0]);
}

const clipEnds = new WeakMap<FormationClip, number[]>();
function frameEnds(clip: FormationClip): number[] {
  const cached = clipEnds.get(clip);
  if (cached) return cached;
  let ms = 0;
  const ends = clip.frames.map(frame => (ms += frame[5]));
  clipEnds.set(clip, ends);
  return ends;
}

export function getFormationTransitionHalfSeconds(profile: FormationSpriteProfile): number {
  const ends = frameEnds(profile.itemLayers.aboveItems);
  return clipEntry(ends, ends.length - 1) / 2000;
}

function frameAt(ends: number[], ms: number): number {
  let low = 0;
  let high = ends.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (ms < clipEntry(ends, mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

export function resolveFormationPlayback(
  profile: FormationSpriteProfile, elapsedSeconds: number, settlementOffsetSeconds: number | null,
  idleEnabled: boolean, secondsSinceSettlement: number | null = null,
): { phase: "static" | "idle" | "transition"; frame: number } {
  const transition = frameEnds(profile.itemLayers.aboveItems);
  const duration = clipEntry(transition, transition.length - 1);
  if (settlementOffsetSeconds !== null) {
    const ms = duration / 2 + settlementOffsetSeconds * 1000;
    if (ms >= 0 && ms < duration) return { phase: "transition", frame: frameAt(transition, ms) };
  }
  if (!idleEnabled) return { phase: "static", frame: 0 };
  const idle = frameEnds(profile.idle);
  const elapsed = secondsSinceSettlement === null ? elapsedSeconds * 1000
    : profile.resumeIdleMs + secondsSinceSettlement * 1000 - duration / 2;
  const ms = Math.max(0, elapsed) % clipEntry(idle, idle.length - 1);
  return { phase: "idle", frame: frameAt(idle, ms) };
}

function getClipFrame(clip: FormationClip, frameIndex: number, textures: FormationTextures,
  initialize: (texture: Texture) => void): Texture | null {
  const [page, x, y, width, height] = clipEntry(clip.frames, frameIndex);
  return textures.get("3d-top-view/" + clipEntry(clip.pages, page), initialize, { index: frameIndex, x, y, width, height });
}

function place(sprite: Sprite, texture: Texture | null, rect: FormationRect): void {
  const renderGroup = sprite.parentRenderGroup;
  if (renderGroup && sprite.visible && texture && sprite.texture.source !== texture.source) {
    // Pixi 的旧批次可能继续绑定已被阵型纹理缓存释放的源，即使批次中已经没有 Sprite 使用它。
    renderGroup.structureDidChange = true;
  }
  sprite.visible = texture !== null;
  sprite.texture = texture ?? Texture.EMPTY;
  if (!texture) return;
  sprite.position.set(rect[0], rect[1]);
  sprite.width = rect[2];
  sprite.height = rect[3];
}

/** 整个容器用格作局部单位，屏幕空间绘制保证字形及角标始终正立。 */
// AI-CORRECTION 2026-11-29：俯视素材仍用格作局部单位；完整静态蓝图直接按投影后的像素尺寸绘制。
export class FormationSprite extends LayeredRenderSprite {
  private lastClip: FormationClip | null = null;
  private lastPagePath = "";
  private lastForegroundPagePath = "";
  private lastLabelProfile: FormationSpriteProfile | null = null;
  private readonly body = new Sprite({ label: "formation-body" });
  private foreground: Sprite | null = null;
  private readonly border = new Sprite({ label: "formation-full-border" });
  private readonly markers = CORNERS.map(corner => ({ corner, sprite: new Sprite({ label: `formation-marker-${corner}` }) }));
  private readonly backing = new Sprite({ label: "formation-level-backing" });
  private readonly level = new Text({
    label: "formation-level",
    text: "",
    style: { fontSize: 64, fontWeight: "700", tagStyles: { zero: { fill: "#ff3b30" } } },
  });

  constructor(key: string, blueprint = false) {
    super(`formation.${key}`);
    this.level.anchor.set(0.5);
    this.getRootOfLayer(blueprint ? "blueprintProjection" : "groundProjection")
      .addChild(this.body, this.border, ...this.markers.map(marker => marker.sprite), this.backing, this.level);
  }

  setPosition(x: number, y: number): void {
    for (const root of this.getAllRoots()) root.position.set(x, y);
  }

  updateBlueprint(texture: Texture | null, width: number, height: number): void {
    for (const root of this.getAllRoots()) root.scale.set(1);
    if (this.foreground) this.foreground.visible = false;
    place(this.body, texture, [0, 0, width, height]);
    this.border.visible = this.backing.visible = this.level.visible = false;
    for (const { sprite } of this.markers) sprite.visible = false;
    this.lastClip = null;
  }

  update(instance: FormationSpriteInstance, manifest: FormationSpriteManifest, textures: FormationTextures,
    initialize: (texture: Texture) => void, rotation: GridRotation, width: number, height: number): boolean {
    // AI-REMOVED 2026-11-28:
    // Reason: 未配置阵列只需要白色线框，位图还包含底色和网格。
    // Trigger: 用户要求线框改为白色并在选择阵列时隐藏。
    // Evidence: 原位图会与独立范围描边一起显示。
    // Replacement: range-presentation.ts 的单一道白框。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // if (!manifest || instance.visual === "white") {
    //   place(this.body, textures.get("3d-top-view/sprites/magic_spawner_range_white.webp", initialize), [0, 0, 1, 1]);
    //   this.scale.set(width, height);
    //   this.border.visible = this.backing.visible = this.level.visible = false;
    //   for (const { sprite } of this.markers) sprite.visible = false;
    //   this.lastClip = null;
    //   return false;
    // }
    if (instance.visual === "white") return false;

    const profile = manifest.profiles[instance.visual];
    const tier = instance.tier;
    const [cw, ch] = manifest.canvasCells;
    const whole: FormationRect = [0, 0, cw, ch];
    const texture = (path: string) => textures.get("3d-top-view/" + path, initialize);
    const playback = resolveFormationPlayback(profile, instance.elapsedSeconds, instance.settlementOffsetSeconds,
      tier > 0 && instance.idleEnabled, instance.secondsSinceSettlement);
    const full = tier === profile.fullAtLevel;
    const fullBody = full ? profile.fullBody : null;
    const frameOverlayPath = full ? profile.fullFrameOverlay : null;
    const frameOverlay = frameOverlayPath ? texture(frameOverlayPath) : null;
    const still = texture(fullBody ?? profile.static);
    // 满阶的动画逐帧合成角花。冷加载期间先显示已有的满阶静态图。
    const animationCanUseFrame = frameOverlayPath === null || frameOverlay !== null;
    let body = still;
    let foreground: Texture | null = null;
    let animated = false;
    const { belowItems, aboveItems: transition } = profile.itemLayers;
    const transitionEnds = frameEnds(transition);
    const transitionMs = clipEntry(transitionEnds, transitionEnds.length - 1);
    const offsetMs = instance.settlementOffsetSeconds === null ? Infinity : instance.settlementOffsetSeconds * 1000;
    // 生效前一个片长预热起始与中点页；播放过程中只预热当前页的后继。
    // AI-CORRECTION 2026-11-28：若真实快照发布更慢，提前到足以跨过一个快照区间时唤醒。
    // AI-CORRECTION 2026-12-11：分层后预热同一逻辑帧使用的上下两页。
    const wakeAheadMs = Math.max(transitionMs, (instance.settlementWakeAheadSeconds ?? 0) * 1000);
    const approaching = offsetMs >= -transitionMs / 2 - wakeAheadMs && offsetMs < -transitionMs / 2;
    const prewarmTransitionFrame = (frame: number) => {
      texture(pageForFrame(transition, frame));
      texture(pageForFrame(profile.idle, clipEntry(belowItems, frame)));
    };
    if (approaching) {
      prewarmTransitionFrame(0);
      prewarmTransitionFrame(frameAt(transitionEnds, transitionMs / 2));
    }
    if (playback.phase !== "static") {
      const isTransition = playback.phase === "transition";
      const clip = isTransition ? transition : profile.idle;
      const foregroundPath = isTransition ? pageForFrame(transition, playback.frame) : "";
      const bodyIndex = isTransition ? clipEntry(belowItems, playback.frame) : playback.frame;
      const [page, x, y, w, h] = clipEntry(profile.idle.frames, bodyIndex);
      const path = "3d-top-view/" + clipEntry(profile.idle.pages, page);
      const frame = textures.get(path, initialize, { index: bodyIndex, x, y, width: w, height: h });
      const above = isTransition ? getClipFrame(transition, playback.frame, textures, initialize) : null;
      // 只有同一逻辑帧的上下两层都可用，才推进结算画面。
      if (frame && (!isTransition || above) && animationCanUseFrame) {
        body = frame;
        foreground = above;
        animated = true;
        this.lastClip = clip;
        this.lastPagePath = path;
        this.lastForegroundPagePath = foregroundPath;
      } else if (this.lastClip === clip && animationCanUseFrame) {
        // 慢网跨页时保留本实例已绘制的帧，完成解码后按当前仿真时间直接取帧。
        // AI-CORRECTION 2026-11-28：完成解码后按当前表现时间直接取帧。
        textures.get(this.lastPagePath, initialize);
        body = this.body.texture;
        if (this.lastForegroundPagePath && this.foreground) {
          texture(this.lastForegroundPagePath);
          foreground = this.foreground.texture;
        }
        animated = true;
      } else {
        this.lastClip = null;
      }
      const clipPage = isTransition ? clipEntry(transition.frames, playback.frame)[0] : page;
      const nextPage = clip.pages[clipPage + 1];
      if (nextPage !== undefined) texture(nextPage);
      else if (!isTransition) texture(clipEntry(clip.pages, 0));
      else if (instance.idleEnabled && tier > 0) {
        const resume = frameAt(frameEnds(profile.idle), profile.resumeIdleMs);
        texture(pageForFrame(profile.idle, resume));
      }
      if (isTransition && playback.frame + 1 < belowItems.length) {
        texture(pageForFrame(profile.idle, clipEntry(belowItems, playback.frame + 1)));
      }
    } else {
      this.lastClip = null;
    }
    place(this.body, body, whole);
    place(this.border, animated || fullBody === null ? frameOverlay : null, whole);
    if (foreground && !this.foreground) {
      this.foreground = new Sprite({ label: "formation-foreground", blendMode: "normal" });
      this.getRootOfLayer("aboveBeltCargo").addChild(this.foreground);
    }
    if (this.foreground) place(this.foreground, foreground, whole);
    for (const root of this.getAllRoots()) root.scale.set(width / cw, height / ch);

    const placements = profile.placementsByLevel[String(Math.max(1, tier))];
    let directionMask = 0;
    for (const direction of instance.incomingDirections) {
      directionMask |= 1 << CORNERS.indexOf(resolveFormationMarkerDirection(direction, rotation));
    }
    for (const [i, { corner, sprite: marker }] of this.markers.entries()) {
      marker.visible = false;
      if (placements && (directionMask & (1 << i))) place(marker, texture(profile.deviceMarker), placements[corner]);
    }
    place(this.backing, texture(profile.levelBacking), manifest.levelBackingRectCells);
    const style = manifest.levelText;
    this.level.visible = true;
    const effectiveTier = tier === 0 ? "<zero>0</zero>" : tier;
    const label = `${effectiveTier}阶/${instance.layoutTier}阶`;
    const labelChanged = this.level.text !== label || this.lastLabelProfile !== profile;
    if (!labelChanged) return playback.phase !== "static" || approaching;
    this.lastLabelProfile = profile;
    this.level.text = label;
    if (this.level.style.fontFamily !== style.fontFamily) this.level.style.fontFamily = style.fontFamily;
    if (this.level.style.fill !== style.color) this.level.style.fill = style.color;
    this.level.position.set(...style.centerCells);
    const scale = style.fontSizeCells / 64;
    this.level.scale.set(Math.min(scale, style.maxWidthCells / this.level.getLocalBounds().width), scale);
    return playback.phase !== "static" || approaching;
  }
}
