import { Assets, Texture } from "pixi.js"
// AI-REMOVED 2026-11-12: 显示偏好改由显式快照订阅；REQ-048 D5；Replacement: presentation.subscribe；Risk: Low；Human Review: Required
// import { reaction } from "mobx"
import type { Renderer } from "pixi.js"

import type { ScenePresentation } from "@/domain/document/scene-view-input"
import type { SceneSnapshotSource } from "@/domain/shared/scene-snapshot"
import { RenderResourceScope } from "./render-resource-scope"
import { TextureAssetLeases } from "./texture-asset-leases"
import type { DeviceSpriteAnimationDefinition } from "@/domain/registry"
import { resolveRenderResolutionFromPresentation } from "@/renderer/render-resolution"
import { createItemIconAssetUrl, createPublicAssetUrl } from "@/shared/browser/public-asset-url"
import {
  CUSTOM_REGISTRY_ASSET_ID,
  CUSTOM_REGISTRY_BLUEPRINT_ASSET_PATH,
  CUSTOM_REGISTRY_DEVICE_ASSET_PATH,
  CUSTOM_REGISTRY_MASK_ASSET_PATH,
} from "@/shared/browser/custom-registry-assets"
import { DEVICE_SPRITE_ANIMATION_MAX_TEXTURE_SIZE } from "@/shared/device-sprite-animation"
import { LogisticsMaterialTextureCache, type LogisticsDynamicSession } from "./logistics-material-textures"
import { TexturePerfDiagnostics } from "./texture-perf-diagnostics"
import { loadDeviceAnimationTexture } from "./device-animation-texture-loader"

import {
  DeviceAnimationTextureCache,
  // AI-REMOVED 2026-09-13:
  // Reason: 不再读取默认驻留预算。
  // Trigger: 用户要求任一动画触发全阶段全帧驻留，最后同类实例离屏超过 20 秒才回收。
  // Evidence: 原软预算会裁剪阶段，5 秒离屏策略提前取消队列。
  // Replacement: DeviceAnimationTextureCache 全量策略
  // Risk: 全量驻留提高内存与显存占用。
  // Human Review: Required
  // Original code:
  // DEFAULT_ANIMATION_RESIDENCY_BYTES,
  type DeviceAnimationTextures,
  type DeviceAnimationTextureStats,
} from "./device-animation-textures"

import {
  applyBitmapTextureConfig,
  createRenderTextureConfig,
  type RenderTextureConfig,
} from "./texture-config"

const PREFIX_DEVICE_SPRITE = "device-sprite-"
const PREFIX_BLUEPRINT_SPRITE = "blueprint-sprite-"
const PREFIX_BLUEPRINT_MASKS = "blueprint-masks-"
const PREFIX_TOP_VIEW_AVATAR = "top-view-avatar-"
const PREFIX_BLUEPRINT_AVATAR = "blueprint-avatar-"
const PREFIX_TEXTURE = "texture-"
const PREFIX_DEVICE_MASKS = "device-masks-"
const PREFIX_ITEM_ICON = "item-icon-"
const BELT_CARGO_BOX_TEXTURE_KEY = "belt-cargo-box"
const TOP_VIEW_ASSET_ROOT = "3d-top-view"
const customRegistryTexturePaths = new Map([
  [PREFIX_DEVICE_SPRITE + CUSTOM_REGISTRY_ASSET_ID, CUSTOM_REGISTRY_DEVICE_ASSET_PATH],
  [PREFIX_TOP_VIEW_AVATAR + CUSTOM_REGISTRY_ASSET_ID, CUSTOM_REGISTRY_DEVICE_ASSET_PATH],
  [PREFIX_BLUEPRINT_SPRITE + CUSTOM_REGISTRY_ASSET_ID, CUSTOM_REGISTRY_BLUEPRINT_ASSET_PATH],
  [PREFIX_BLUEPRINT_AVATAR + CUSTOM_REGISTRY_ASSET_ID, CUSTOM_REGISTRY_BLUEPRINT_ASSET_PATH],
  [PREFIX_DEVICE_MASKS + CUSTOM_REGISTRY_ASSET_ID, CUSTOM_REGISTRY_MASK_ASSET_PATH],
  [PREFIX_BLUEPRINT_MASKS + CUSTOM_REGISTRY_ASSET_ID, CUSTOM_REGISTRY_MASK_ASSET_PATH],
])
const fallbackTextures = new WeakSet<Texture>()

/** 回退身份与图片尺寸无关，合法的 16×16 精灵也能正常显示。 */
export function isFallbackTexture(texture: Texture): boolean {
  return fallbackTextures.has(texture)
}

/**
 * TextureActions 是 src/renderer/texture 对外唯一出口。
 * 目录外代码不得 import texture 目录下其他任何东西。
 * AI-CORRECTION 2026-09-05: 动画结果类型通过 texture/index.ts 公开；运行时加载仍统一由 TextureActions 提供。
 * AI-CORRECTION 2026-09-12: texture/index.ts 额外公开诊断收集器，由 TextureActions 持有并交给主渲染诊断使用。
 */
interface TextureActions {
  readonly performanceDiagnostics: TexturePerfDiagnostics;
  getReadyTexture(key: string): Texture | undefined;
  getReadyLogisticsStatic(key: string): Texture | undefined;
  getTexture(unifiedResourceKey: string, requirement?: "required" | "optional"): Promise<Texture>;
  watchTextureRecovery(unifiedResourceKey: string, onRecovered: (texture: Texture) => void): () => void;
  getDeviceAnimation(spriteId: string, definition: DeviceSpriteAnimationDefinition): Promise<DeviceAnimationTextures | null>;
  getDeviceAnimationStats(): DeviceAnimationTextureStats;
  getLogisticsStatic(key: string): Promise<Texture>;
  acquireLogisticsDynamic(): LogisticsDynamicSession;
  supportsLogisticsAnimation(): boolean;
  getLogisticsMaterialStats(): ReturnType<LogisticsMaterialTextureCache["getStats"]>;
  destroy(): void;
}

class TextureActionsImpl implements TextureActions {
  public readonly performanceDiagnostics = new TexturePerfDiagnostics(() => this.deviceAnimations.getStats())
  private textureConfig: RenderTextureConfig

  private readonly readyTextures = new Map<string, Texture>()
  private readonly texturePromisesByKey = new Map<string, Promise<Texture>>()
  private readonly textureRecoveryListenersByKey = new Map<string, Set<(texture: Texture) => void>>()
  private readonly textureRetryTimersByKey = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly textureRetryAttemptsByKey = new Map<string, number>()
  private readonly loggedTextureFailures = new Set<string>()
  private bodyAliases: Promise<Record<string, string>> | null = null
  private readonly trackedBitmapTextures = new Set<Texture>()
  private readonly disposeResolutionReaction: (() => void) | null
  private readonly renderer: Renderer
  private readonly presentation: SceneSnapshotSource<ScenePresentation>
  private readonly syncTextureConfigState: (textureConfig: RenderTextureConfig) => void
  private readonly deviceAnimations: DeviceAnimationTextureCache
  private readonly logisticsMaterials = new LogisticsMaterialTextureCache((texture) => this.renderer.texture.initSource(texture.source))
  private readonly leases = new TextureAssetLeases()
  private readonly animationLeases = new TextureAssetLeases()
  private readonly ownedFallbackTextures = new Set<Texture>()
  private readonly resources: RenderResourceScope
  private destroyed = false

  public constructor(options: {
    renderer: Renderer;
    presentation: SceneSnapshotSource<ScenePresentation>;
    resources: RenderResourceScope;
    syncTextureConfigState?: (textureConfig: RenderTextureConfig) => void;
  }) {
    this.renderer = options.renderer
    this.presentation = options.presentation
    this.resources = options.resources
    this.syncTextureConfigState = options.syncTextureConfigState ?? (() => undefined)
    const initialResolution = resolveRenderResolutionFromPresentation(options.presentation.getSnapshot(), 1)
    this.textureConfig = createRenderTextureConfig({
      resolution: initialResolution,
    })
    this.syncTextureConfigState(this.textureConfig)
    this.deviceAnimations = new DeviceAnimationTextureCache({
      // AI-REMOVED 2026-09-13:
      // Reason: 遗留 localStorage 预算不能缩减整套驻留。
      // Trigger: 用户要求任一动画触发全阶段全帧驻留，最后同类实例离屏超过 20 秒才回收。
      // Evidence: 原软预算会裁剪阶段，5 秒离屏策略提前取消队列。
      // Replacement: DeviceAnimationTextureCache 全量策略
      // Risk: 全量驻留提高内存与显存占用。
      // Human Review: Required
      // Original code:
      // budgetBytes: readAnimationResidencyBudget(this.app?.state.settings?.debugMode === true),
      uploadTexture: (texture) => {
        const startedAt = performance.now()
        let failed = true
        try {
          this.renderer.texture.initSource(texture.source)
          failed = false
        } finally {
          this.performanceDiagnostics.record("preupload", texture.source, performance.now() - startedAt, false, failed)
        }
      },
      loadManifest: (path) => this.resources.track((async () => {
        const response = await fetch(path, { credentials: "same-origin" })
        if (!response.ok) {
          throw new Error(`Animation manifest request failed with ${response.status}: ${path}`)
        }
        return response.json()
      })()),
      loadTexture: (path, resolution) => this.resources.track(this.performanceDiagnostics.load(path, () => this.animationLeases.acquire(path, () => loadDeviceAnimationTexture(path, resolution)))),
      unloadTexture: async (path, texture) => {
        this.trackedBitmapTextures.delete(texture)
        await this.performanceDiagnostics.unload(path, texture, () => this.animationLeases.release(path))
      },
      configureTexture: (texture) => {
        this.trackedBitmapTextures.add(texture)
        applyBitmapTextureConfig(texture, this.textureConfig)
      },
      getMaxTextureSize: () => {
        if ("gl" in this.renderer && this.renderer.gl) {
          return Number(this.renderer.gl.getParameter(this.renderer.gl.MAX_TEXTURE_SIZE))
        }
        if ("gpu" in this.renderer && this.renderer.gpu) {
          return this.renderer.gpu.device.limits.maxTextureDimension2D
        }
        return DEVICE_SPRITE_ANIMATION_MAX_TEXTURE_SIZE
      },
    })

    // AI-REMOVED 2026-11-12:
    // Reason: 纹理管理器只读取 ScenePresentation，不持有 AppContract。
    // Trigger: REQ-048 D5；Evidence: 多视图具有独立 DPR 和显示投影。
    // Replacement: presentation.subscribe
    // Risk: Low；Human Review: Required
    //     this.disposeResolutionReaction = this.app === null
    //       ? null
    //       : reaction(
    //         () => resolveRenderResolutionFromPresentation(
    //           this.app,
    //           this.textureConfig.renderResolution,
    //         ),
    //         (resolution) => {
    //           this.syncResolution(resolution)
    //         },
    //       )
    this.disposeResolutionReaction = this.presentation.subscribe((presentation) => {
      this.syncResolution(resolveRenderResolutionFromPresentation(presentation, this.textureConfig.renderResolution))
    })
  }

// AI-REMOVED 2026-11-12:
// Reason: 直接 Assets 加载绕过视图的资源租约和异步刷新。
// Trigger: REQ-048 按需绘制及多视图资源释放。
// Evidence: Sprite 存在三个直接加载入口；缓存消费者需重新通知所属 View。
// Replacement: TextureActions.getTexture，optional 保留装饰失败降级。
// Risk: Low；不改变必要纹理失败策略。
// Human Review: Required
// Original code:
//   public getTexture(unifiedResourceKey: string): Promise<Texture> {
//     const existing = this.texturePromisesByKey.get(unifiedResourceKey)
//     if (existing !== undefined) {
//       return existing
//     }
//
//     const promise = this.resolveTexture(unifiedResourceKey).catch((error) => {
//       if (!this.loggedTextureFailures.has(unifiedResourceKey)) {
//         this.loggedTextureFailures.add(unifiedResourceKey)
//         console.warn("Texture path resolution failed; retrying while visible", { key: unifiedResourceKey, error })
//       }
//       return this.createFallbackTexture()
//     })
//     this.resources.track(promise.then((texture) => {
//       if (isFallbackTexture(texture)) throw new Error(`Required texture unavailable: ${unifiedResourceKey}`)
//       return texture
//     }))
//     this.texturePromisesByKey.set(unifiedResourceKey, promise)
//     return promise
//   }
//
  public getReadyTexture(key: string): Texture | undefined {
    return this.readyTextures.get(key)
  }

  public getReadyLogisticsStatic(key: string): Texture | undefined {
    return this.logisticsMaterials.getReadyStatic(key)
  }

  public getTexture(unifiedResourceKey: string, requirement: "required" | "optional" = "required"): Promise<Texture> {
    let promise = this.texturePromisesByKey.get(unifiedResourceKey)
    if (promise === undefined) {
      promise = this.resolveTexture(unifiedResourceKey).catch((error) => {
        if (!this.loggedTextureFailures.has(unifiedResourceKey)) {
          this.loggedTextureFailures.add(unifiedResourceKey)
          console.warn("Texture path resolution failed; retrying while visible", { key: unifiedResourceKey, error })
        }
        return this.createFallbackTexture()
      }).then(texture => {
        if (!this.destroyed && !isFallbackTexture(texture)) this.readyTextures.set(unifiedResourceKey, texture)
        return texture
      })
      this.texturePromisesByKey.set(unifiedResourceKey, promise)
    }
    // 缓存复用 GPU 纹理；每个新消费者仍拥有一次就绪通知。
    const acquisition = promise.then(texture => texture)
    this.resources.track(acquisition.then((texture) => {
      if (requirement === "required" && isFallbackTexture(texture)) throw new Error(`Required texture unavailable: ${unifiedResourceKey}`)
      return texture
    }))
    return acquisition
  }

  public watchTextureRecovery(unifiedResourceKey: string, onRecovered: (texture: Texture) => void): () => void {
    const listeners = this.textureRecoveryListenersByKey.get(unifiedResourceKey) ?? new Set<(texture: Texture) => void>()
    listeners.add(onRecovered)
    this.textureRecoveryListenersByKey.set(unifiedResourceKey, listeners)

    void this.getTexture(unifiedResourceKey).then((texture) => {
      if (this.destroyed || !listeners.has(onRecovered)) return
      if (isFallbackTexture(texture)) {
        this.scheduleTextureRetry(unifiedResourceKey)
      } else {
        listeners.delete(onRecovered)
        if (listeners.size === 0) this.textureRecoveryListenersByKey.delete(unifiedResourceKey)
        onRecovered(texture)
      }
    })

    return () => {
      listeners.delete(onRecovered)
      if (listeners.size > 0) return
      this.textureRecoveryListenersByKey.delete(unifiedResourceKey)
      const timer = this.textureRetryTimersByKey.get(unifiedResourceKey)
      if (timer !== undefined) clearTimeout(timer)
      this.textureRetryTimersByKey.delete(unifiedResourceKey)
      this.textureRetryAttemptsByKey.delete(unifiedResourceKey)
    }
  }

  private scheduleTextureRetry(unifiedResourceKey: string): void {
    if (this.destroyed || this.textureRetryTimersByKey.has(unifiedResourceKey)
      || !this.textureRecoveryListenersByKey.has(unifiedResourceKey)) return
    const attempt = this.textureRetryAttemptsByKey.get(unifiedResourceKey) ?? 0
    const delayMs = Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5))
    this.textureRetryAttemptsByKey.set(unifiedResourceKey, attempt + 1)
    const timer = setTimeout(() => {
      this.textureRetryTimersByKey.delete(unifiedResourceKey)
      if (this.destroyed || !this.textureRecoveryListenersByKey.has(unifiedResourceKey)) return
      this.texturePromisesByKey.delete(unifiedResourceKey)
      void this.getTexture(unifiedResourceKey).then((texture) => {
        if (this.destroyed) return
        if (isFallbackTexture(texture)) {
          this.scheduleTextureRetry(unifiedResourceKey)
          return
        }
        this.textureRetryAttemptsByKey.delete(unifiedResourceKey)
        const listeners = this.textureRecoveryListenersByKey.get(unifiedResourceKey)
        this.textureRecoveryListenersByKey.delete(unifiedResourceKey)
        for (const listener of listeners ?? []) listener(texture)
      })
    }, delayMs)
    this.textureRetryTimersByKey.set(unifiedResourceKey, timer)
  }

  public destroy(): void {
    this.destroyed = true
    this.performanceDiagnostics.syncDebugState(false)
    this.deviceAnimations.destroy()
    this.logisticsMaterials.destroy()
    this.leases.destroy()
    this.animationLeases.destroy()
    for (const texture of this.ownedFallbackTextures) texture.destroy(true)
    this.ownedFallbackTextures.clear()
    this.disposeResolutionReaction?.()
    this.readyTextures.clear()
    this.texturePromisesByKey.clear()
    for (const timer of this.textureRetryTimersByKey.values()) clearTimeout(timer)
    this.textureRetryTimersByKey.clear()
    this.textureRetryAttemptsByKey.clear()
    this.textureRecoveryListenersByKey.clear()
    this.loggedTextureFailures.clear()
    this.trackedBitmapTextures.clear()
  }

  public getDeviceAnimation(spriteId: string, definition: DeviceSpriteAnimationDefinition): Promise<DeviceAnimationTextures | null> {
    return this.resources.track(this.deviceAnimations.get(spriteId, definition))
  }

  public getDeviceAnimationStats(): DeviceAnimationTextureStats {
    return this.deviceAnimations.getStats()
  }

  public getLogisticsStatic(key: string): Promise<Texture> {
    return this.resources.track(this.logisticsMaterials.getStatic(key).then(texture => texture))
  }

  public acquireLogisticsDynamic(): LogisticsDynamicSession {
    const session = this.logisticsMaterials.acquireDynamic()
    this.resources.track(session.ready)
    return session
  }

  public supportsLogisticsAnimation(): boolean {
    return "context" in this.renderer && this.renderer.context.webGLVersion === 2
  }

  public getLogisticsMaterialStats(): ReturnType<LogisticsMaterialTextureCache["getStats"]> {
    return this.logisticsMaterials.getStats()
  }

  private syncResolution(resolution: number): void {
    if (resolution === this.textureConfig.renderResolution) {
      return
    }

    this.textureConfig = createRenderTextureConfig({ resolution })
    this.syncTextureConfigState(this.textureConfig)

    for (const texture of this.trackedBitmapTextures) {
      applyBitmapTextureConfig(texture, this.textureConfig)
    }
  }

  private async resolveTexture(key: string): Promise<Texture> {
    const paths = await this.resolveCandidatePaths(key)

    if (paths.length === 0) {
      return this.createFallbackTexture()
    }

    for (const path of paths) {
      try {
        const texture = await this.leases.acquire(path, () => Assets.load<Texture>(path))
        if (this.destroyed) {
          return texture
        }
        this.trackedBitmapTextures.add(texture)
        this.loggedTextureFailures.delete(key)
        return applyBitmapTextureConfig(texture, this.textureConfig)
      } catch (error) {
        // Try next candidate
        // AI-CORRECTION 2026-08-31: published raster 已收敛为单一 WebP 候选；失败后直接进入既有 fallback texture。
        if (!this.loggedTextureFailures.has(key)) {
          this.loggedTextureFailures.add(key)
          console.warn("Texture load failed; retrying while visible", { key, path, error })
        }
      }
    }

    return this.createFallbackTexture()
  }

  private async resolveBodySpriteId(spriteId: string): Promise<string> {
    if (!/^[a-zA-Z0-9_-]+$/.test(spriteId)) throw new Error(`Invalid device sprite ID: ${spriteId}`)
    this.bodyAliases ??= (async () => {
      const response = await fetch(createPublicAssetUrl(`${TOP_VIEW_ASSET_ROOT}/body-aliases.json`), { credentials: "same-origin" })
      if (!response.ok) throw new Error(`Body alias request failed with ${response.status}`)
      const value: unknown = await response.json()
      if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid body alias map")
      const aliases = value as Record<string, unknown>
      for (const [alias, target] of Object.entries(aliases)) {
        if (!/^[a-zA-Z0-9_-]+$/.test(alias) || typeof target !== "string"
          || !/^[a-zA-Z0-9_-]+$/.test(target) || alias === target || target in aliases) {
          throw new Error(`Invalid body alias: ${alias}`)
        }
      }
      return aliases as Record<string, string>
    })().catch((error) => {
      this.bodyAliases = null
      throw error
    })
    const aliases = await this.bodyAliases
    return aliases[spriteId] ?? spriteId
  }

  private async resolveCandidatePaths(key: string): Promise<string[]> {
    const customRegistryPath = customRegistryTexturePaths.get(key)
    if (customRegistryPath !== undefined) return [createPublicAssetUrl(customRegistryPath)]

    if (key === BELT_CARGO_BOX_TEXTURE_KEY) {
      return [createPublicAssetUrl(`${TOP_VIEW_ASSET_ROOT}/logistics/cargo/empty-box.webp`)]
    }

    if (key.startsWith(PREFIX_DEVICE_SPRITE)) {
      const id = await this.resolveBodySpriteId(key.slice(PREFIX_DEVICE_SPRITE.length))
      return [createPublicAssetUrl(`${TOP_VIEW_ASSET_ROOT}/sprites/${id}.webp`)]
    }

    if (key.startsWith(PREFIX_BLUEPRINT_SPRITE)) {
      const id = key.slice(PREFIX_BLUEPRINT_SPRITE.length)
      return [createPublicAssetUrl(`blueprint-view/sprites/${id}.webp`)]
    }

    if (key.startsWith(PREFIX_BLUEPRINT_MASKS)) {
      const id = key.slice(PREFIX_BLUEPRINT_MASKS.length)
      return [createPublicAssetUrl(`blueprint-view/sprite-masks/${id}.webp`)]
    }

    if (key.startsWith(PREFIX_TOP_VIEW_AVATAR)) {
      const id = key.slice(PREFIX_TOP_VIEW_AVATAR.length)
      return [createPublicAssetUrl(`${TOP_VIEW_ASSET_ROOT}/avatar/${id}.webp`)]
    }

    if (key.startsWith(PREFIX_BLUEPRINT_AVATAR)) {
      const id = key.slice(PREFIX_BLUEPRINT_AVATAR.length)
      return [createPublicAssetUrl(`blueprint-view/avatar/${id}.webp`)]
    }

    if (key.startsWith(PREFIX_TEXTURE)) {
      const id = key.slice(PREFIX_TEXTURE.length)
      // AI-REMOVED 2026-08-31:
      // Reason: public 发布位图已统一为 WebP，PNG 不再是有效运行时资源。
      // Trigger: 用户要求删除 PNG 回退，避免 PWA 下载重复素材并让缺失 WebP fail-fast。
      // Evidence: 当前浏览器目标支持 WebP；public raster policy 要求非 WebP 位图为 0。
      // Replacement: 下方 WebP-only candidate。
      // Risk: WebP 缺失时直接返回既有红色 fallback texture，不再静默加载旧 PNG。
      // Human Review: Required
      //
      // Original code:
      // return [createPublicAssetUrl(`textures/${id}.webp`), createPublicAssetUrl(`textures/${id}.png`)]
      return [createPublicAssetUrl(`textures/${id}.webp`)]
    }

    if (key.startsWith(PREFIX_DEVICE_MASKS)) {
      const id = await this.resolveBodySpriteId(key.slice(PREFIX_DEVICE_MASKS.length))
      // AI-REMOVED 2026-08-31:
      // Reason: top-view mask 已完成 WebP-only 迁移，同名 PNG 不是 active WebP 的等价回退。
      // Trigger: 用户要求删除 PNG 回退并移除 PWA 重复下载。
      // Evidence: 34 组 paired mask 解码像素均不同；8 个 PNG-only mask 已迁移为 lossless WebP。
      // Replacement: 下方 WebP-only candidate。
      // Risk: WebP 发布遗漏会显式进入 fallback texture，便于暴露产物错误。
      // Human Review: Required
      //
      // Original code:
      // return [
      //   createPublicAssetUrl(`${TOP_VIEW_ASSET_ROOT}/sprite-masks/${id}.webp`),
      //   createPublicAssetUrl(`${TOP_VIEW_ASSET_ROOT}/sprite-masks/${id}.png`),
      // ]
      return [createPublicAssetUrl(`${TOP_VIEW_ASSET_ROOT}/sprite-masks/${id}.webp`)]
    }

    if (key.startsWith(PREFIX_ITEM_ICON)) {
      const id = key.slice(PREFIX_ITEM_ICON.length)
      if (id === CUSTOM_REGISTRY_ASSET_ID) return [createItemIconAssetUrl(id)]
      // AI-REMOVED 2026-08-31:
      // Reason: item icon 发布边界只允许 WebP，不再维护不存在的 PNG 候选。
      // Trigger: 用户要求全部 public 位图统一 WebP 并删除 PNG fallback。
      // Evidence: public/item-icons 当前全部为 WebP，目标浏览器均支持 WebP。
      // Replacement: 下方 WebP-only candidate。
      // Risk: 缺失 WebP 时进入既有 fallback texture。
      // Human Review: Required
      //
      // Original code:
      // return [createPublicAssetUrl(`item-icons/${id}.webp`), createPublicAssetUrl(`item-icons/${id}.png`)]
      return [createPublicAssetUrl(`item-icons/${id}.webp`)]
    }

    return []
  }

  private createFallbackTexture(): Texture {
    if (this.destroyed) return Texture.EMPTY
    const canvas = document.createElement("canvas")
    canvas.width = 16
    canvas.height = 16
    const ctx = canvas.getContext("2d")
    if (ctx !== null) {
      ctx.fillStyle = "#ff0000"
      ctx.fillRect(0, 0, 16, 16)
    }
    const texture = Texture.from(canvas)
    fallbackTextures.add(texture)
    this.ownedFallbackTextures.add(texture)
    return texture
  }
}

/**
 * 工厂函数，是 src/renderer/texture 对目录外唯一的公开入口。
 * 返回的 TextureActions 只有 getTexture 与 destroy 两个方法。
 * AI-CORRECTION 2026-09-05: 增加 getDeviceAnimation，按 spriteId 共享完整四阶段纹理与并集遮罩。
 * AI-CORRECTION 2026-09-06: 增加动画分页驻留统计；getDeviceAnimation 改为按实例返回页级纹理会话。
 * AI-CORRECTION 2026-09-10: 增加物流静态图集、可释放的动态材质会话及驻留统计。
 * AI-CORRECTION 2026-09-12: 增加只读 performanceDiagnostics，采集动画生命周期及实际 WebGL 上传。
 * textureConfig 作为内部状态由 render host 持有，不额外 export。
 */
export function createTextureActions(options: {
  renderer: Renderer;
  presentation: SceneSnapshotSource<ScenePresentation>;
  resources: RenderResourceScope;
  syncTextureConfigState?: (textureConfig: RenderTextureConfig) => void;
}): TextureActions {
  return new TextureActionsImpl(options)
}

// AI-REMOVED 2026-09-13:
// Reason: 取消调试预算开关，整套与 20 秒规则始终生效。
// Trigger: 用户要求任一动画触发全阶段全帧驻留，最后同类实例离屏超过 20 秒才回收。
// Evidence: 原软预算会裁剪阶段，5 秒离屏策略提前取消队列。
// Replacement: DeviceAnimationTextureCache.reconcileResidency
// Risk: 全量驻留提高内存与显存占用。
// Human Review: Required
// Original code:
// /** 仅调试实验覆盖软预算；不推测设备显存，不新增产品设置。 */
// function readAnimationResidencyBudget(debug: boolean): number {
//   if (debug) {
//     try {
//       const raw = localStorage.getItem("industrial-planner:animation-residency-mib")
//       const mib = raw === null || raw.trim() === "" ? NaN : Number(raw)
//       if (Number.isFinite(mib) && mib >= 0 && mib <= 4096) return mib * 1024 * 1024
//     } catch {
//       // 存储不可用时使用实验默认预算。
//     }
//   }
//   return DEFAULT_ANIMATION_RESIDENCY_BYTES
// }
