import type { GridRect } from "@/domain/shared/grid";
import { areGridRectsIntersecting } from "@/shared/geometry/power-range";
import { resolveViewportRectFromWorldGridRect } from "@/shared/geometry/viewport-transform";

import { createPublicAssetUrl } from "@/shared/browser/public-asset-url";
import type { FormationSpriteManifest } from "@/shared/formation-sprite-assets";

import type { RenderLayerMap } from "../sprites";
import type { RenderResourceScope } from "../texture";
import {
  FormationSprite, FORMATION_ROOT, getFormationTransitionHalfSeconds,
  resolveBlueprintFormationCanvasRect, resolveFormationCanvasRect, type FormationDirection,
} from "./formation-sprite";
import { FORMATION_RETRY_COOLDOWN_MS, FormationTextures, loadFormationResource } from "./formation-textures";
import type { RangeFrameContext } from "./types";

/** 阵列投影的静态外观；white 表示未选择相位或布局非法。 */
// AI-CORRECTION 2026-11-28：white 由通用范围绘制器显示白框，阵列精灵仅管理定相外观。
export type FormationSpriteVisual = "ming" | "hui" | "heng" | "white";

export interface FormationSpriteInstance {
  readonly key: string;
  readonly gridRect: GridRect;
  readonly visual: FormationSpriteVisual;
  /** 运行中的有效阶；布局预览假定已配置供阵均在工作。 */
  readonly tier: number;
  /** 当前有效布局的供阵可达阶，与运行中供气状态无关。 */
  readonly layoutTier: number;
  readonly incomingDirections: readonly FormationDirection[];
  /** 画布表现时钟，用于素材取帧。 */
  readonly elapsedSeconds: number;
  readonly idleEnabled: boolean;
  /** 相对预测或已锁定的片段中点的表现秒数。 */
  readonly settlementOffsetSeconds: number | null;
  /** 按真实公开进度预估的下一 tick 墙钟间距。 */
  readonly settlementWakeAheadSeconds?: number;
  /** 距最近片段中点的表现秒数，用于接回循环素材。 */
  readonly secondsSinceSettlement: number | null;
}

// AI-REMOVED 2026-12-11:
// Reason: 场景为所有 Sprite 统一解析具名位置，阵列图层只管理投影实例。
// Trigger: 阵面与货物上层分开绘制。
// Evidence: 旧插入点只支持移动一个阵列容器。
// Replacement: RenderLayerMap 的具名位置。
// Risk: Low
// Human Review: Required
// Original code:
// interface FormationLayerInsertionPoint {
//   readonly parent: Container;
//   readonly before: Container;
// }

// AI-REMOVED 2026-11-28:
// Reason: 单一静态纹理无法承载动画分层和等阶标记。
// Trigger: 接入阵列专用精灵。
// Evidence: 原图层为每个阵列仅分配 Sprite，按足印拉伸。
// Replacement: FormationSprite、FormationTextures 和下方 FormationSpriteLayer。
// Risk: 纹理改为按需持有，冷加载需等待重绘。
// Human Review: Required
// Original code:
// const SPRITE_ID_BY_VISUAL: Readonly<Record<FormationSpriteVisual, string>> = {
//   ming: "magic_spawner_range_ming",
//   hui: "magic_spawner_range_hui",
//   heng: "magic_spawner_range_heng",
//   white: "magic_spawner_range_white",
// };
//
// const FORMATION_VISUALS: readonly FormationSpriteVisual[] = ["ming", "hui", "heng", "white"];
//
// interface FormationSpriteEntry {
//   readonly sprite: Sprite;
// }
//
// interface FormationTextureSource {
//   getTexture(key: string, requirement?: "required" | "optional"): Promise<Texture>;
// }
//
/**
 * 明晦炉 / 分影明晦炉阵列区域的静态投影。
 *
 * 2026-11-25：只做区域静态外观，不接等阶角标与流光；未选择相位或布局非法时使用白色。
 * 贴图与来源见 resources/formation-sprite-sources.json，运行时只读 public/3d-top-view/sprites。
 */
// AI-CORRECTION 2026-11-28：图层依照阵列 manifest 创建专用动画实例及画布。
// AI-REMOVED 2026-11-28:
// Reason: 单一静态纹理无法承载动画分层和等阶标记。
// Trigger: 接入阵列专用精灵。
// Evidence: 原图层为每个阵列仅分配 Sprite，按足印拉伸。
// Replacement: FormationSprite、FormationTextures 和下方 FormationSpriteLayer。
// Risk: 纹理改为按需持有，冷加载需等待重绘。
// Human Review: Required
// Original code:
// export class FormationSpriteLayer {
//   readonly container = new Container();
//   private readonly entries = new Map<string, FormationSpriteEntry>();
//   private readonly textures = new Map<FormationSpriteVisual, Texture | null>();
//   private readonly initializedTextures = new WeakSet<Texture>();
//
//   constructor(textureManager: FormationTextureSource, resources: RenderResourceScope) {
//     this.container.label = "formation-projections";
//     for (const visual of FORMATION_VISUALS) {
//       this.textures.set(visual, null);
//       const loading = textureManager
//         .getTexture(`device-sprite-${SPRITE_ID_BY_VISUAL[visual]}`, "optional")
//         .then((texture) => {
//           this.textures.set(visual, texture);
//         })
//         .catch(() => {
//           this.textures.set(visual, null);
//         });
//       resources.track(loading);
//     }
//   }
//
//   sync(ctx: RangeFrameContext, instances: readonly FormationSpriteInstance[]): void {
//     const retained = new Set<string>();
//     for (const instance of instances) {
//       if (!areGridRectsIntersecting(instance.gridRect, ctx.visibleGridRect)) continue;
//       const rect = resolveViewportRectFromWorldGridRect({ ...ctx, gridRect: instance.gridRect });
//       if (rect === null) continue;
//       const texture = this.textures.get(instance.visual) ?? null;
//       const entry = this.ensureEntry(instance.key);
//       retained.add(instance.key);
//       if (texture === null) {
//         entry.sprite.visible = false;
//         continue;
//       }
//       if (!this.initializedTextures.has(texture)) {
//         this.initializedTextures.add(texture);
//         ctx.initializeTexture(texture);
//       }
//       entry.sprite.texture = texture;
//       entry.sprite.visible = true;
//       entry.sprite.position.set(rect.left + rect.width / 2, rect.top + rect.height / 2);
//       entry.sprite.width = rect.width;
//       entry.sprite.height = rect.height;
//     }
//     for (const [key, entry] of this.entries) {
//       if (retained.has(key)) continue;
//       entry.sprite.visible = false;
//     }
//   }
//
//   destroy(): void {
//     for (const entry of this.entries.values()) entry.sprite.destroy();
//     this.entries.clear();
//     this.container.destroy();
//   }
//
//   private ensureEntry(key: string): FormationSpriteEntry {
//     const existing = this.entries.get(key);
//     if (existing !== undefined) return existing;
//     const sprite = new Sprite(Texture.EMPTY);
//     sprite.anchor.set(0.5);
//     sprite.roundPixels = true;
//     sprite.visible = false;
//     this.container.addChild(sprite);
//     const entry: FormationSpriteEntry = { sprite };
//     this.entries.set(key, entry);
//     return entry;
//   }
// }
//
export class FormationSpriteLayer {
  // AI-REMOVED 2026-12-11:
  // Reason: 每个独立投影可同时申请背景根和物品上方根。
  // Trigger: 阵列结算素材分层。
  // Evidence: 一个共享根只能绑定一个场景位置。
  // Replacement: FormationSprite 的私有根和场景的 RenderLayerMap。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // readonly container = new Container({ label: "formation-projections" });
  private readonly entries = new Map<string, FormationSprite>();
  private readonly textures: FormationTextures;
  private manifest: FormationSpriteManifest | null = null;
  private loading = false;
  private retryAfter = 0;
  private continuous = false;
  private useBlueprintStyle = false;
  private readonly controller = new AbortController();

  constructor(
    private readonly resources: RenderResourceScope,
    private readonly layers: RenderLayerMap,
  ) {
    this.textures = new FormationTextures(resources);
    globalThis.addEventListener?.("online", () => {
      this.retryAfter = 0;
      this.textures.resetFailures();
      resources.requestRedraw();
    }, { signal: this.controller.signal });
  }

  getTransitionHalfSeconds(visual: FormationSpriteVisual): number | null {
    return this.manifest && visual !== "white" ? getFormationTransitionHalfSeconds(this.manifest.profiles[visual]) : null;
  }

  private requestManifest(): void {
    if (this.loading || performance.now() < this.retryAfter) return;
    this.loading = true;
    const signal = this.controller.signal;
    const task = loadFormationResource(() => fetch(createPublicAssetUrl(FORMATION_ROOT + "manifest.json"), { signal }).then(async response => {
      if (!response.ok) throw new Error(`Formation manifest: HTTP ${response.status}`);
      const manifest: FormationSpriteManifest = await response.json();
      if (manifest.schemaVersion !== 2) throw new Error(`Unsupported formation manifest version: ${manifest.schemaVersion}`);
      if (!signal.aborted) this.manifest = manifest;
    }), () => !signal.aborted).catch((error: unknown) => {
      if (!this.retryAfter) console.warn("Formation manifest unavailable", error);
      this.retryAfter = performance.now() + FORMATION_RETRY_COOLDOWN_MS;
    }).finally(() => { this.loading = false; });
    this.resources.track(task);
  }

  sync(ctx: RangeFrameContext, instances: readonly FormationSpriteInstance[], useBlueprintStyle: boolean): void {
    this.continuous = false;
    if (instances.length === 0 && this.entries.size === 0) return;
    if (this.useBlueprintStyle !== useBlueprintStyle) {
      this.clearEntries();
      this.useBlueprintStyle = useBlueprintStyle;
    }
    const retained = new Set<string>();
    const manifest = this.manifest;
    this.textures.begin();
    for (const instance of instances) {
      if (instance.visual === "white") continue;
      let canvas: GridRect;
      if (useBlueprintStyle) {
        canvas = resolveBlueprintFormationCanvasRect(instance.gridRect, ctx.displayRotation);
      } else if (manifest) {
        canvas = resolveFormationCanvasRect(instance.gridRect, manifest);
      } else {
        // 清单尚未到达时也要检查足印外围半格，否则视口边缘可能永远不触发加载。
        const { x, y, width, height } = instance.gridRect;
        if (areGridRectsIntersecting({ x: x - 0.5, y: y - 0.5, width: width + 1, height: height + 1 }, ctx.visibleGridRect)) this.requestManifest();
        continue;
      }
      if (!areGridRectsIntersecting(canvas, ctx.visibleGridRect)) continue;
      const rect = resolveViewportRectFromWorldGridRect({ ...ctx, gridRect: canvas });
      if (!rect) continue;
      // AI-REMOVED 2026-12-11:
      // Reason: 每个投影在场景具名位置独立持有绘制根。
      // Trigger: 结算片段同时绘制阵面和货物上层。
      // Evidence: 同一个投影需同时保留两个排序位置。
      // Replacement: FormationSprite.attach 和场景的惰性具名位置。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // if (retained.size === 0) {
      //   const { parent, before } = useBlueprintStyle ? this.insertionPoints.blueprint : this.insertionPoints.background;
      //   if (this.container.parent !== parent) {
      //     parent.addChildAt(this.container, parent.getChildIndex(before));
      //   }
      // }
      let sprite = this.entries.get(instance.key);
      if (!sprite) {
        sprite = new FormationSprite(instance.key, useBlueprintStyle);
        sprite.attach(this.layers);
        this.entries.set(instance.key, sprite);
      }
      retained.add(instance.key);
      if (useBlueprintStyle) {
        const texture = this.textures.get(`blueprint-view/formations/${instance.visual}.webp`, ctx.initializeTexture);
        sprite.updateBlueprint(texture, rect.width, rect.height);
      } else if (manifest) {
        const animated = sprite.update(instance, manifest, this.textures, ctx.initializeTexture, ctx.displayRotation ?? 0, rect.width, rect.height);
        this.continuous ||= animated;
      }
      sprite.setPosition(rect.left, rect.top);
    }
    for (const [key, sprite] of this.entries) {
      if (retained.has(key)) continue;
      sprite.destroy();
      this.entries.delete(key);
    }
    this.textures.end();
  }

  needsContinuousFrame(): boolean { return this.continuous; }

  destroy(): void {
    this.controller.abort();
    this.clearEntries();
    this.textures.destroy();
  }

  private clearEntries(): void {
    for (const sprite of this.entries.values()) sprite.destroy();
    this.entries.clear();
  }
}
