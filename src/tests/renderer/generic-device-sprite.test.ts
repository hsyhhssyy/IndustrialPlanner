import { runInAction } from "mobx";
import { createRenderTestScene } from "@/tests/helpers/render-test-scene";
import { loadBlueprintFromFile, createWorldDocumentFromBlueprint } from "@/tests/simulation/blueprint-test-helpers";
import { createSimulationHost } from "@/simulation/simulation-host";
import type { ActiveTool } from "@/domain/app";
const cleanups: Array<() => void> = [];
afterEach(() => { for (const dispose of cleanups.splice(0).reverse()) dispose(); vi.restoreAllMocks(); });
import type { LogisticsMaterialEntityState } from "@/shared/logistics-material"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("pixi.js", () => {
  class MockTextStyle {
    public fontSize?: number

    public constructor(options: { fontSize?: number }) {
      Object.assign(this, options)
    }
  }

  const MockCanvasTextMetrics = {
    measureText: vi.fn((text: string, style: { fontSize?: number }) => ({
      width: Array.from(text).length * (style.fontSize ?? 0) * 0.6,
    })),
  }

  class MockContainer {
    public readonly children: unknown[] = []
    public parent: {
      removeChild: (child: MockContainer) => void;
    } | null = null
    public alpha = 1
    public visible = true
    public mask: unknown = null

    public addChild<T extends { parent: unknown }>(child: T): T {
      child.parent = this
      this.children.push(child)
      return child
    }

    public removeChild(child: unknown): void {
      const index = this.children.indexOf(child)
      if (index >= 0) {
        this.children.splice(index, 1)
      }

      if (child && typeof child === "object" && "parent" in child) {
        (child as { parent: unknown }).parent = null
      }
    }

    public destroy(): void {
      this.children.length = 0
      this.parent = null
    }
  }

  class MockSprite {
    public static instances: MockSprite[] = []
    public readonly anchor = {
      set: vi.fn(),
    }
    public parent: {
      removeChild: (child: MockSprite) => void;
    } | null = null
    public x = 0
    public y = 0
    public width = 0
    public height = 0
    public rotation = 0
    public roundPixels = false
    public visible = true
    public alpha = 1
    public tint = 0xffffff
    public mask: unknown = null
    private currentTexture: unknown

    public constructor(texture: unknown) {
      this.currentTexture = texture
      MockSprite.instances.push(this)
    }

    public destroy(): void {}

    public get texture(): unknown {
      return this.currentTexture
    }

    public set texture(value: unknown) {
      this.currentTexture = value
    }
  }

  class MockText {
    public readonly anchor = {
      set: vi.fn(),
    }
    public parent: {
      removeChild: (child: MockText) => void;
    } | null = null
    public x = 0
    public y = 0
    public rotation = 0
    public visible = true
    public text: string
    public style: unknown

    public constructor(options: { text: string; style: unknown }) {
      this.text = options.text
      this.style = options.style
    }

    public destroy(): void {}
  }

  class MockTilingSprite {
    public readonly anchor = {
      set: vi.fn(),
    }
    public parent: {
      removeChild: (child: MockTilingSprite) => void;
    } | null = null
    public x = 0
    public y = 0
    public width = 0
    public height = 0
    public rotation = 0
    public roundPixels = false
    public visible = true
    public tint = 0xffffff
    public tilePosition = { x: 0, y: 0 }
    public mask: unknown = null
    public tileScale = { set: vi.fn() }
    private currentTexture: unknown

    public constructor(options: { texture: unknown; width: number; height: number }) {
      this.currentTexture = options.texture
      this.width = options.width
      this.height = options.height
    }

    public destroy(): void {}

    public get texture(): unknown {
      return this.currentTexture
    }

    public set texture(value: unknown) {
      this.currentTexture = value
    }
  }

  class MockGraphics {
    public parent: {
      removeChild: (child: MockGraphics) => void;
    } | null = null
    public roundPixels = false
    public visible = true
    public mask: unknown = null
    public readonly rectCalls: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    }> = []
    public readonly strokeCalls: unknown[] = []
    public readonly fillCalls: unknown[] = []

    public constructor(options?: { roundPixels?: boolean }) {
      if (options?.roundPixels) {
        this.roundPixels = true
      }
    }

    public rect(x: number, y: number, width: number, height: number): this {
      this.rectCalls.push({ x, y, width, height })
      return this
    }

    public stroke(options?: unknown): this {
      this.strokeCalls.push(options)
      return this
    }

    public fill(options?: unknown): this {
      this.fillCalls.push(options)
      return this
    }

    public cut(): this {
      return this
    }

    public clear(): this {
      return this
    }

    public destroy(): void {}
  }

  class MockTexture {
    public static readonly EMPTY = { id: "empty-texture", width: 0 }
    public static readonly WHITE = { id: "white-texture", width: 0 }
    public static from(): object {
      return { id: "resource-fallback-texture", width: 16, height: 16, destroy: vi.fn() }
    }
  }

  const MockAssets = {
    load: vi.fn((path: string) => Promise.resolve({ id: path, width: 64 })),
  }

  return {
    CanvasTextMetrics: MockCanvasTextMetrics,
    Container: MockContainer,
    Sprite: MockSprite,
    Text: MockText,
    TextStyle: MockTextStyle,
    TilingSprite: MockTilingSprite,
    Graphics: MockGraphics,
    Texture: MockTexture,
    Assets: MockAssets,
  }
})

import { AYU_DARK_THEME, AYU_LIGHT_THEME } from "@/app/theme"
import { Assets, Texture } from "pixi.js"
import { EntityCollectionType } from "@/domain/editor/types/editor-types"
import type { RegistryContract } from "@/domain/registry"
import { createNetworkRegistryContract } from "@/registry"
import type { EntityDefinition } from "@/domain/registry/types/entity-definition"
import {
  FluidDomain,
  ItemDomainFlag,
  type ItemDomainFlag as ItemDomainFlags,
} from "@/domain/shared/item-domain-flags"
import { BeltSprite } from "@/renderer/sprites/belt-sprite"
import { GenericDeviceSprite } from "@/renderer/sprites/generic-device-sprite"
import { createTextureActions } from "@/renderer/texture/texture-manager"
import { PipeSprite } from "@/renderer/sprites/pipe-sprite"
// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// import { createRegistryContract } from "@/registry"

// AI-REMOVED 2026-11-12:
// Reason: 测试视口由真实 View 创建，旧假视口常量不再使用。
// Trigger: REQ-048 SceneViewInput 迁移。
// Evidence: 正式接口已接收 presentation/resources 或显式 View。
// Replacement: 下方真实场景绑定。
// Risk: Low
// Human Review: Required
// Original code:
// import { WORLD_GRID_CELL_PIXEL_SIZE } from "@/shared/geometry/viewport-transform"

import { resolveAppThemeColorNumber } from "@/shared/theme/app-theme-color"

interface RenderedSpriteSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  roundPixels: boolean;
  visible: boolean;
  texture: unknown;
  tint?: number;
  alpha?: number;
  mask?: unknown;
}

// AI-REMOVED 2026-06-14:
// Reason: 未使用，ESLint no-unused-vars
// Trigger: ESLint 检查报错
// Evidence: 测试文件中定义但从未引用
// Replacement: None
// Risk: Low — 仅测试辅助类型
// Human Review: Not Required
//
// Original code:
// interface RenderedGraphicsSnapshot {
//   visible: boolean;
//   strokeCalls: unknown[];
// }

interface RenderedTextSnapshot {
  x: number;
  y: number;
  rotation: number;
  visible: boolean;
  text: string;
  style: {
    fill?: number;
    fontSize?: number;
    stroke?: unknown;
    dropShadow?: unknown;
    wordWrapWidth?: number;
  };
}

describe("GenericDeviceSprite", () => {
  const BODY_KEY = "device-sprite-item_port_storager_1"
  const MASK_KEY = "device-masks-item_port_storager_1"
  const BLUEPRINT_BODY_KEY = "blueprint-sprite-item_port_storager_1"
  const BLUEPRINT_MASK_KEY = "blueprint-masks-item_port_storager_1"
  const TOP_VIEW_AVATAR_KEY = "top-view-avatar-item_port_storager_1"
  // AI-REMOVED 2026-09-12:
  // Reason: 设备标签统一读取 3D View 目录内的白色右下投影 avatar。
  // Trigger: 用户要求替换灰色蓝图 avatar 的标签用途，并将新资源放入 3D View avatar 目录。
  // Evidence: resolveDeviceLabelIconTextureKey 现固定返回 top-view-avatar key。
  // Replacement: TOP_VIEW_AVATAR_KEY。
  // Risk: Low；蓝图本体样式仍由 BLUEPRINT_BODY_KEY 与 BLUEPRINT_MASK_KEY 独立验证。
  // Human Review: Required
  //
  // Original code:
  // const BLUEPRINT_AVATAR_KEY = "blueprint-avatar-item_port_storager_1"
  const PIPE_BODY_KEY = "device-sprite-pipe_straight_1x1"
  const PIPE_MASK_KEY = "device-masks-pipe_straight_1x1"
  const PIPE_TOP_VIEW_AVATAR_KEY = "top-view-avatar-pipe_straight_1x1"
  const LOGISTICS_BODY_KEY = "device-sprite-item_log_splitter"
  const LOGISTICS_MASK_KEY = "device-masks-item_log_splitter"
  const LOGISTICS_BLUEPRINT_BODY_KEY = "blueprint-sprite-item_log_splitter"
  const LOGISTICS_BLUEPRINT_MASK_KEY = "blueprint-masks-item_log_splitter"
  const LOGISTICS_TOP_VIEW_AVATAR_KEY = "top-view-avatar-item_log_splitter"
  const SOLID_INPUT_KEY = "texture-solid-port-chevron-input"
  const SOLID_OUTPUT_KEY = "texture-solid-port-chevron-output"
  const LIQUID_INPUT_KEY = "texture-liquid-port-chevron-input"
  const LIQUID_OUTPUT_KEY = "texture-liquid-port-chevron-output"

  it.each(["device", "belt"] as const)("同步首帧使用已就绪的 %s 本体", async kind => {
    const body = createLoadedTextureMock("resident-body")
    const mask = createPendingItemTexture()
    const isDevice = kind === "device"
    const host = createRenderHostStub({}, { gameShowDeviceNames: false },
      isDevice ? "generic-sprite-01" : "generic-sprite-19")
    host.textureManager.getReadyTexture.mockImplementation(key => key === BODY_KEY ? body : undefined)
    host.textureManager.getReadyLogisticsStatic.mockImplementation(key => key === "belt/straight" ? body : undefined)
    host.textureManager.getTexture.mockImplementation(key => {
      if (key === BODY_KEY) return Promise.resolve(body)
      if (key === MASK_KEY) return mask.promise
      return Promise.reject(new Error(`Unexpected texture: ${key}`))
    })
    const sprite = isDevice
      ? new GenericDeviceSprite("dummy-entity-1", createEntityDefinitionStub(), host as never)
      : new BeltSprite("belt-entity-1", createBeltEntityDefinitionStub(), host as never)
    const entityLayer = createLayerStub()
    sprite.attach({
      background: {} as never, entityLow: {} as never, entityHigh: {} as never,
      logisticsBelt: {} as never, logisticsPipe: {} as never, draft: {} as never,
      entity: entityLayer as never, overlay: createLayerStub() as never,
    })
    const context = createRenderContextStub(host, { selectionIds: [], previewIds: [] })
    sprite.syncLayout({ x: 10, y: 20, width: 32, height: 32, rotation: 0 }, context)

    const renderedBody = resolveEntitySprite(entityLayer)
    expect(renderedBody).toMatchObject({ visible: true, x: 26, y: 36 })
    expect(renderedBody?.texture).toBe(body)
    expect(host.textureManager.getLogisticsStatic).not.toHaveBeenCalled()
    if (isDevice) expect(host.textureManager.getTexture).toHaveBeenCalledWith(MASK_KEY)

    sprite.destroy()
    host.invalidate.mockClear()
    mask.resolve(createLoadedTextureMock("late-mask"))
    await flushMicrotasks(8)
    expect(host.invalidate).not.toHaveBeenCalled()
  })

  it("loads the sprite texture before making the device visible", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
    }, undefined, "generic-sprite-01")
    const sprite = new GenericDeviceSprite(
      "dummy-entity-1",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 90,
    }, createRenderContextStub(renderHost, { selectionIds: [], previewIds: [] }))
// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// {
//       theme: AYU_LIGHT_THEME,
//       workspace: {
//         editor: {
//           state: {
//             viewport: {
//               gridCellPixelSize: WORLD_GRID_CELL_PIXEL_SIZE,
//             },
//             collections: {
//               [EntityCollectionType.selection]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.marquee]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.reverseMarquee]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.preview]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.ghost]: {
//                 contains: () => false,
//               },
//             },
//           },
//         },
//       } as never,
//       logisticsPortOccupancy: null,
//       suppressBelts: false,
//       suppressPipes: false,
//       time: {
//         nowMs: 1000,
//         deltaMs: 16.67,
//       },
//     }


    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(BODY_KEY)
    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(MASK_KEY)
    expect(resolveEntitySprite(entityLayer)).toMatchObject({ texture: Texture.EMPTY, visible: false })

    await flushMicrotasks(8)

    const entityRoot = entityLayer.addChild.mock.calls[0]?.[0] as {
      children?: unknown[];
    } | undefined

    expect(entityRoot).toBeDefined()

    if (!entityRoot) {
      throw new Error("Expected GenericDeviceSprite to attach an entity root container.")
    }

    const renderedSprite = entityRoot.children?.[0]

    expect(renderedSprite).toBeDefined()

    if (!renderedSprite) {
      throw new Error("Expected GenericDeviceSprite to attach a Pixi sprite.")
    }

    const attachedSprite = renderedSprite as unknown as RenderedSpriteSnapshot

    expect(attachedSprite.texture).toBe(resolvedTexture)
    expect(attachedSprite.visible).toBe(true)
    expect(attachedSprite.roundPixels).toBe(true)
    expect(attachedSprite.x).toBe(40)
    expect(attachedSprite.y).toBe(40)
    expect(attachedSprite.width).toBe(32)
    expect(attachedSprite.height).toBe(48)
    expect(attachedSprite.rotation).toBeCloseTo(Math.PI / 2)
  })

  it("restores a failed blueprint body and label avatar after their shared texture retries", async () => {
    vi.useFakeTimers()
    const assetsLoad = vi.mocked(Assets.load)
    const originalLoad = assetsLoad.getMockImplementation()
    const attempts = new Map<string, number>()
    const spriteId = "item_port_sp_sub_hub_1"
    const bodyPath = `/blueprint-view/sprites/${spriteId}.webp`
    const maskPath = `/blueprint-view/sprite-masks/${spriteId}.webp`
    const avatarPath = `/3d-top-view/avatar/${spriteId}.webp`
    const bodyTexture = createLoadedTextureMock("recovered-core-body")
    const maskTexture = createLoadedTextureMock("core-mask")
    const avatarTexture = createLoadedTextureMock("recovered-core-avatar")
    assetsLoad.mockImplementation((path) => {
      const url = String(path)
      const attempt = (attempts.get(url) ?? 0) + 1
      attempts.set(url, attempt)
      if ((url.endsWith(bodyPath) || url.endsWith(avatarPath)) && attempt === 1) {
        return Promise.reject(new Error("temporary asset failure"))
      }
      return Promise.resolve(url.endsWith(bodyPath) ? bodyTexture
        : url.endsWith(maskPath) ? maskTexture
          : url.endsWith(avatarPath) ? avatarTexture
            : createLoadedTextureMock(url)) as never
    })

// AI-REMOVED 2026-11-12:
// Reason: 纹理资源归属改为单 View。
// Trigger: REQ-048 TextureActions 契约迁移。
// Evidence: createTextureActions 需要 presentation 与 resources。
// Replacement: 下方真实场景资源。
// Risk: Low
// Human Review: Required
// Original code:
// const manager = createTextureActions({ renderer: {} as never, app: null })
    const renderHost = createRenderHostStub({}, {
      gameUseBlueprintStyleDeviceImages: true,
      gameShowDeviceIcons: true,
    }, "generic-sprite-02")
    const manager = createTextureActions({ renderer: {} as never, presentation: renderHost.input.presentation, resources: renderHost.resources })
    Object.assign(renderHost, { textureManager: manager })
    const definition = {
      ...createEntityDefinitionStub(),
      id: "sp_sub_hub_1",
      spriteId,
      footprint: { width: 9, height: 9 },
    }
    const sprite = new GenericDeviceSprite("recovering-core", definition, renderHost as never)
    const fallbackBody = createLoadedTextureMock("photo-fallback")
    const internals = sprite as unknown as {
      body: RenderedSpriteSnapshot;
      deviceIcon: RenderedSpriteSnapshot;
      staticBodyTexture: ReturnType<typeof createLoadedTextureMock> | null;
      staticMaskTexture: ReturnType<typeof createLoadedTextureMock> | null;
      isTextureReady: boolean;
      applyDevicePresentationTextures: () => void;
      loadFallbackTexture: (version: number, onlyWhileMissing?: boolean) => Promise<boolean>;
    }
    internals.loadFallbackTexture = vi.fn(async () => {
      internals.staticBodyTexture = fallbackBody
      internals.applyDevicePresentationTextures()
      internals.isTextureReady = true
      internals.body.visible = true
      return true
    })

    try {
      sprite.attach({
        background: {} as never,
        entityLow: {} as never,
        entityHigh: {} as never,
        logisticsBelt: {} as never,
        logisticsPipe: {} as never,
        draft: {} as never,
        entity: createLayerStub() as never,
        overlay: createLayerStub() as never,
      })
      const context = createRenderContextStub(renderHost, { selectionIds: [], previewIds: [] })
      // AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// Object.assign(context.workspace, { app: createRenderContextAppStub(renderHost) })

      const layout = { x: 16, y: 24, width: 144, height: 144, rotation: 0 as const }
      sprite.syncLayout(layout, context)
      await flushMicrotasks(12)
      sprite.syncRuntime(layout, context)
      await flushMicrotasks(12)

      expect(internals.body.texture).toBe(fallbackBody)
      expect(internals.staticMaskTexture).toBe(maskTexture)
      expect(internals.deviceIcon.visible).toBe(false)
      await vi.advanceTimersByTimeAsync(1000)
      await flushMicrotasks(12)
      expect(internals.body.texture).toBe(bodyTexture)
      expect(internals.staticMaskTexture).toBe(maskTexture)
      expect(internals.deviceIcon.texture).toBe(avatarTexture)
      expect(internals.deviceIcon.visible).toBe(true)
      expect(attempts.get(bodyPath)).toBe(2)
      expect(attempts.get(avatarPath)).toBe(2)
    } finally {
      sprite.destroy()
      manager.destroy()
      if (originalLoad !== undefined) assetsLoad.mockImplementation(originalLoad)
      vi.useRealTimers()
    }
  })

  it("独立静态素材延迟时使用缺图 fallback，不借用 atlas 首帧", async () => {
    const independentBodyTexture = createLoadedTextureMock("independent-static-body")
    const independentMaskTexture = createLoadedTextureMock("independent-static-mask")
    const fallbackBodyTexture = createLoadedTextureMock("missing-sprite-fallback-body")
    const fallbackMaskTexture = createLoadedTextureMock("missing-sprite-fallback-mask")
    const animationFrame = createLoadedTextureMock("animation-close-idle-frame")
    const animationMask = createLoadedTextureMock("animation-mask")
    let resolveIndependentBody!: (texture: ReturnType<typeof createLoadedTextureMock>) => void
    let resolveIndependentMask!: (texture: ReturnType<typeof createLoadedTextureMock>) => void
    const independentBodyLoad = new Promise<ReturnType<typeof createLoadedTextureMock>>((resolve) => {
      resolveIndependentBody = resolve
    })
    const independentMaskLoad = new Promise<ReturnType<typeof createLoadedTextureMock>>((resolve) => {
      resolveIndependentMask = resolve
    })
    const renderHost = createRenderHostStub({}, { gameShowDeviceNames: false }, "generic-sprite-03")
    renderHost.textureManager.getTexture.mockImplementation((key: string) => {
      if (key === BODY_KEY) return independentBodyLoad
      if (key === MASK_KEY) return independentMaskLoad
      return Promise.reject(new Error(`Missing texture stub for key: ${key}`))
    })
    Object.assign(renderHost.textureManager, {
      getDeviceAnimation: vi.fn(() => Promise.resolve({
        definition: {
          clips: Object.fromEntries(["open", "open_idle", "close", "close_idle"].map((phase) => [phase, {
            frameCount: 1,
            frameDurationMs: 100,
            frameEndTimesMs: [100],
            durationMs: 100,
            pages: [{ file: `${phase}-0.webp`, rows: 1, columns: 1, frameCount: 1, firstFrameIndex: 0 }],
            pageIndexByFrame: [0],
          }])),
          clipIds: ["open", "open_idle", "close", "close_idle"],
          playback: {
            statusChangeMode: "cycle-end",
            fallbackClip: "close_idle",
            staticClip: "open",
            statusClips: { normal: "open_idle" },
            openTransitionClip: "open",
            closeTransitionClip: "close",
            clipOptions: {
              open: { playing: true, restart: true, loop: false },
              open_idle: { playing: true, restart: true, loop: true },
              close: { playing: true, restart: true, loop: false },
              close_idle: { playing: true, restart: true, loop: false },
            },
            sourceStatuses: {},
          },
          closeIdleMode: "hold-last",
          frameWidth: 2,
          frameHeight: 2,
          resolution: 1,
          maskFile: "mask.webp",
        },
        mask: animationMask,
        frameWidth: 2,
        frameHeight: 2,
        hasFrame: vi.fn(() => true),
        prepareFrame: vi.fn(async () => animationFrame),
        commitFrame: vi.fn(() => animationFrame),
        setVisible: vi.fn(),
        destroy: vi.fn(),
      })),
    })
    Object.assign(renderHost.scene.app.internalState.settings, {
      gamePlayDeviceAnimations: true,
    })
    const definition: EntityDefinition = {
      ...createEntityDefinitionStub(),
      spriteAnimation: {
        closeIdleMode: "hold-last",
      },
    }
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const sprite = new GenericDeviceSprite("animated-device", definition, renderHost as never)
    const spriteInternals = sprite as unknown as {
      staticBodyTexture: ReturnType<typeof createLoadedTextureMock> | null;
      staticMaskTexture: ReturnType<typeof createLoadedTextureMock> | null;
      isTextureReady: boolean;
      body: RenderedSpriteSnapshot;
      applyDevicePresentationTextures: () => void;
      loadFallbackTexture: (activeLoadVersion: number, onlyWhileStaticMissing?: boolean) => Promise<boolean>;
    }
    const loadFallbackTexture = vi.fn(async () => {
      if (spriteInternals.staticBodyTexture !== null) return true
      spriteInternals.staticBodyTexture = fallbackBodyTexture
      spriteInternals.staticMaskTexture = fallbackMaskTexture
      spriteInternals.applyDevicePresentationTextures()
      spriteInternals.isTextureReady = true
      spriteInternals.body.visible = true
      return true
    })
    spriteInternals.loadFallbackTexture = loadFallbackTexture
    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    const context = createRenderContextStub(renderHost, { selectionIds: [], previewIds: [] })
    // AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// Object.assign(context.workspace, { app: createRenderContextAppStub(renderHost) })

// AI-REMOVED 2026-11-12:
// Reason: 静态设备实际没有仿真时同样为 closed，不再伪造无效 run 状态。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
//     const contextWorkspace = context.workspace as unknown as {
//       editor: { queries: Record<string, unknown> };
//       simulation: { state: unknown; queries: Record<string, unknown> };
//     }
//     Object.assign(contextWorkspace.editor.queries, {
//       getEntityById: () => ({ id: "animated-device" }),
//     })
//     contextWorkspace.simulation.state = { runningState: "run", timeline: null }
//     Object.assign(contextWorkspace.simulation.queries, {
//       getDeviceOperatingStatus: () => "closed",
//     })
//
    const layout = { x: 16, y: 24, width: 48, height: 32, rotation: 0 as const }

    sprite.syncLayout(layout, context)
    await flushMicrotasks(8)

    expect(resolveEntitySprite(entityLayer)).toMatchObject({
      texture: animationFrame,
      visible: true,
    })
    expect(loadFallbackTexture).toHaveBeenCalledWith(expect.any(Number), true)

    Object.assign(renderHost.scene.app.internalState.settings, {
      gamePlayDeviceAnimations: false,
    })
    sprite.syncRuntime(layout, context)

    expect(resolveEntitySprite(entityLayer)).toMatchObject({
      texture: fallbackBodyTexture,
      visible: true,
    })

    resolveIndependentBody(independentBodyTexture)
    resolveIndependentMask(independentMaskTexture)
    await flushMicrotasks(8)

    expect(resolveEntitySprite(entityLayer)).toMatchObject({
      texture: independentBodyTexture,
      visible: true,
    })
  })

  it("协议核心始终保持工作动画且不受仿真暂停与时间线 seek 影响", async () => {
    const renderHost = createRenderHostStub({}, { gameShowDeviceNames: false }, "generic-sprite-04")
    const definition = renderHost.input.source.registry.queries.findEntityDefinition("sp_hub_1")
    expect(definition?.spriteAnimation).toBeDefined()
    if (definition === null) throw new Error("Missing protocol core definition.")

    const sprite = new GenericDeviceSprite("protocol-core", definition, renderHost as never)
    const context = createRenderContextStub(renderHost, { selectionIds: [], previewIds: [] })
// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
//     const getDeviceOperatingStatus = vi.fn(() => "idle" as const)
//     const workspace = context.workspace as unknown as {
//       editor: { queries: { getEntityById?: (entityId: string) => object } };
//       simulation: {
//         state: object;
//         queries: { getDeviceOperatingStatus?: typeof getDeviceOperatingStatus };
//       };
//     }
//     workspace.editor.queries.getEntityById = () => ({ id: "protocol-core" })
//     workspace.simulation.state = {
//       runningState: "pause",
//       timeline: { isSeeking: true, cursorTickNumber: 42 },
//     }
//     workspace.simulation.queries.getDeviceOperatingStatus = getDeviceOperatingStatus
//
    renderHost.scene.workspace.editor = renderHost.scene.editor;
    const simulation = createSimulationHost(renderHost.scene.workspace, { workerMode: "runtime" });
    cleanups.push(simulation.dispose);
    context.input = { ...context.input, simulation };
    await simulation.actions.start();
    await simulation.actions.enableTimeline();
    simulation.actions.pause();
    const seeking = simulation.actions.seekTimelineToTick(42);
    expect(simulation.state.runningState).toBe("pause");
    const getDeviceOperatingStatus = vi.spyOn(simulation.queries, "getDeviceOperatingStatus");
    const internals = sprite as unknown as {
      animationStatus: string;
      animationPaused: boolean;
      animationSeeking: boolean;
      animationCursor: number | null;
      syncDeviceAnimationInputs: (value: typeof context) => boolean;
    }

    expect(internals.syncDeviceAnimationInputs(context)).toBe(true)
    expect(internals.animationStatus).toBe("normal")
    expect(internals.animationPaused).toBe(false)
    expect(internals.animationSeeking).toBe(false)
    expect(internals.animationCursor).toBeNull()
    expect(getDeviceOperatingStatus).not.toHaveBeenCalled()
    await seeking;
  })

  it("产物变化时隐藏旧图标并加载新纹理，同一产物加载期间不重复请求", async () => {
    const copperTexture = createLoadedTextureMock("copper-powder")
    const ironTexture = createLoadedTextureMock("iron-powder")
    const fixture = createPrimaryOutputIconFixture({ "item-icon-item_copper_powder": copperTexture })
    const pendingIron = createPendingItemTexture()

    try {
      fixture.sync("item_copper_powder")
      await flushMicrotasks()
      expect(fixture.icon()).toMatchObject({ texture: copperTexture, visible: true })

      fixture.renderHost.textureManager.getTexture.mockReturnValueOnce(pendingIron.promise)
      fixture.sync("item_iron_powder")
      expect(fixture.icon()).toMatchObject({ texture: Texture.EMPTY, visible: false })
      fixture.sync("item_iron_powder")
      expect(fixture.renderHost.textureManager.getTexture.mock.calls.filter(([key]) => key === "item-icon-item_iron_powder"))
        .toHaveLength(1)

      pendingIron.resolve(ironTexture)
      await flushMicrotasks()
      expect(fixture.icon()).toMatchObject({ texture: ironTexture, visible: true })
      fixture.sync("item_iron_powder")
      expect(fixture.renderHost.textureManager.getTexture.mock.calls.filter(([key]) => key === "item-icon-item_iron_powder"))
        .toHaveLength(1)
    } finally {
      fixture.sprite.destroy()
    }
  })

  it("产物快速来回切换时迟到的旧请求不能覆盖最新图标", async () => {
    const fixture = createPrimaryOutputIconFixture({})
    const firstCopper = createPendingItemTexture()
    const iron = createPendingItemTexture()
    const lastCopper = createPendingItemTexture()
    const latestTexture = createLoadedTextureMock("latest-copper-powder")
    fixture.renderHost.textureManager.getTexture
      .mockReturnValueOnce(firstCopper.promise)
      .mockReturnValueOnce(iron.promise)
      .mockReturnValueOnce(lastCopper.promise)

    try {
      fixture.sync("item_copper_powder")
      fixture.sync("item_iron_powder")
      fixture.sync("item_copper_powder")
      lastCopper.resolve(latestTexture)
      await flushMicrotasks()
      expect(fixture.icon()).toMatchObject({ texture: latestTexture, visible: true })

      firstCopper.resolve(createLoadedTextureMock("outdated-copper-powder"))
      iron.resolve(createLoadedTextureMock("outdated-iron-powder"))
      await flushMicrotasks()
      expect(fixture.icon()).toMatchObject({ texture: latestTexture, visible: true })
    } finally {
      fixture.sprite.destroy()
    }
  })

  it("旧产物加载失败不能隐藏新产物图标", async () => {
    const ironTexture = createLoadedTextureMock("iron-powder")
    const fixture = createPrimaryOutputIconFixture({ "item-icon-item_iron_powder": ironTexture })
    const pendingCopper = createPendingItemTexture()
    fixture.renderHost.textureManager.getTexture.mockReturnValueOnce(pendingCopper.promise)

    try {
      fixture.sync("item_copper_powder")
      fixture.sync("item_iron_powder")
      await flushMicrotasks()
      expect(fixture.icon()).toMatchObject({ texture: ironTexture, visible: true })
      pendingCopper.reject(new Error("obsolete request failed"))
      await flushMicrotasks()
      expect(fixture.icon()).toMatchObject({ texture: ironTexture, visible: true })
    } finally {
      fixture.sprite.destroy()
    }
  })

  it("当前产物加载失败后可重试，销毁后忽略迟到结果", async () => {
    const ironTexture = createLoadedTextureMock("iron-powder")
    const fixture = createPrimaryOutputIconFixture({ "item-icon-item_iron_powder": ironTexture })
    const failedIron = createPendingItemTexture()
    fixture.renderHost.textureManager.getTexture.mockReturnValueOnce(failedIron.promise)

    try {
      fixture.sync("item_iron_powder")
      failedIron.reject(new Error("temporary request failure"))
      await flushMicrotasks()
      expect(fixture.icon().visible).toBe(false)
      fixture.sync("item_iron_powder")
      await flushMicrotasks()
      expect(fixture.icon()).toMatchObject({ texture: ironTexture, visible: true })

      const pendingCopper = createPendingItemTexture()
      fixture.renderHost.textureManager.getTexture.mockReturnValueOnce(pendingCopper.promise)
      fixture.sync("item_copper_powder")
      const icon = fixture.icon()
      fixture.sprite.destroy()
      pendingCopper.resolve(createLoadedTextureMock("copper-powder"))
      await flushMicrotasks()
      expect(icon).toMatchObject({ texture: Texture.EMPTY, visible: false })
    } finally {
      fixture.sprite.destroy()
    }
  })

  it("draws matching outlined top-view icon and text when the combined label fits", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
      [TOP_VIEW_AVATAR_KEY]: createLoadedTextureMock("top-view-avatar"),
    }, {
      gameShowDeviceIcons: true,
      gameShowDeviceNames: true,
    }, "generic-sprite-09")
    const sprite = new GenericDeviceSprite(
      "dummy-entity-1",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 96,
      height: 96,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    await flushMicrotasks(8)

    const labelRoot = resolveDeviceLabelRoot(entityLayer)
    const icon = labelRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const text = labelRoot?.children?.[1] as RenderedTextSnapshot | undefined

    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(TOP_VIEW_AVATAR_KEY)
    expect(labelRoot?.visible).toBe(true)
    expect(icon?.visible).toBe(true)
    expect(icon?.x).toBeLessThan(text?.x ?? 0)
    expect(icon?.y).toBe(text?.y)
    expect(text?.visible).toBe(true)
// AI-REMOVED 2026-11-12:
// Reason: 显示名称使用正式 i18n，旧翻译桩固定 Storage。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
//     expect(text?.text).toBe("Storage")
    expect(text?.text).toBe("Protocol Stash")
    expect(text?.style.fill).toBe(0xffffff)
    expect(text?.style.stroke).toEqual({
      color: 0x252525,
      width: 1,
      alpha: 0.96,
    })
    expect(text?.style.dropShadow).toEqual({
      color: 0x4c4c4c,
      alpha: 0.72,
      blur: 0,
      distance: Math.SQRT2,
      angle: Math.PI / 4,
    })
  })

  it("draws the custom device name from the scene registry", async () => {
    const registry = createNetworkRegistryContract({
      formatVersion: 1,
      items: [],
      recipes: [],
      entities: [{
        uuid: "c2f06ee9-ad76-4c95-90db-6af19018c4d1",
        name: "Network Relay",
        footprint: { width: 2, height: 2 },
        powerDemand: 0,
        portGroups: [],
        storageSlotGroups: [],
        recipeChannels: [],
        portStorageBindings: [],
        ranges: [],
        allowDuplicateRecipesAcrossChannels: false,
      }],
    })
    const definition = registry.entityDefinitions.find(candidate => candidate.uiGroup === "custom")!
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-custom_registry_unknown": createLoadedTextureMock("network-body"),
      "device-masks-custom_registry_unknown": createLoadedTextureMock("network-mask"),
    }, { gameShowDeviceNames: true, registry, definitionId: definition.id }, "generic-sprite-09")
    const sprite = new GenericDeviceSprite("dummy-entity-1", definition, renderHost as never)
    try {
      sprite.attach({
        background: {} as never,
        entityLow: {} as never,
        entityHigh: {} as never,
        logisticsBelt: {} as never,
        logisticsPipe: {} as never,
        draft: {} as never,
        entity: entityLayer as never,
        overlay: overlayLayer as never,
      })
      sprite.syncLayout({
        x: 16,
        y: 24,
        width: 96,
        height: 96,
        rotation: 0,
      }, createRenderContextStub(renderHost, { selectionIds: [], previewIds: [] }))
      await flushMicrotasks(8)
      const text = resolveDeviceLabelRoot(entityLayer)?.children?.[1] as RenderedTextSnapshot | undefined
      expect(text).toMatchObject({ visible: true, text: "Network Relay" })
    } finally {
      sprite.destroy()
    }
  })

  it("centers an icon-only device label on the footprint", async () => {
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: createLoadedTextureMock("device-texture"),
      [MASK_KEY]: createLoadedTextureMock("device-mask-texture"),
      [TOP_VIEW_AVATAR_KEY]: createLoadedTextureMock("top-view-avatar"),
    }, {
      gameShowDeviceIcons: true,
      gameShowDeviceNames: false,
    }, "generic-sprite-10")
    const sprite = new GenericDeviceSprite(
      "icon-only-device",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 96,
      height: 96,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    await flushMicrotasks(8)

    const labelRoot = resolveDeviceLabelRoot(entityLayer)
    const icon = labelRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const text = labelRoot?.children?.[1] as RenderedTextSnapshot | undefined

    expect(labelRoot?.visible).toBe(true)
    expect(icon?.visible).toBe(true)
    expect(icon?.x).toBe(64)
    expect(icon?.y).toBe(72)
    expect(text?.visible).toBe(false)
  })

  it("hides both device icon and name for AvatarHidden devices", async () => {
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: createLoadedTextureMock("device-texture"),
      [MASK_KEY]: createLoadedTextureMock("device-mask-texture"),
      [TOP_VIEW_AVATAR_KEY]: createLoadedTextureMock("top-view-avatar"),
    }, {
      gameShowDeviceIcons: true,
      gameShowDeviceNames: true,
    }, "generic-sprite-11")
    const sprite = new GenericDeviceSprite(
      "avatar-hidden-device",
      {
        ...createEntityDefinitionStub(),
        tags: ["AvatarHidden"],
      },
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 96,
      height: 96,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    await flushMicrotasks(8)

    const labelRoot = resolveDeviceLabelRoot(entityLayer)
    const icon = labelRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const text = labelRoot?.children?.[1] as RenderedTextSnapshot | undefined

    expect(labelRoot?.visible).toBe(false)
    expect(icon?.visible).toBe(false)
    expect(text?.visible).toBe(false)
  })

  it("centers device label content on footprint instead of offset sprite bounds", async () => {
    const resolvedTexture = createLoadedTextureMock("water-pump-device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("water-pump-mask-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-item_port_water_pump_1": resolvedTexture,
      "device-masks-item_port_water_pump_1": resolvedMaskTexture,
      "top-view-avatar-item_port_water_pump_1": createLoadedTextureMock("water-pump-avatar"),
    }, {
      gameShowDeviceIcons: true,
      gameShowDeviceNames: true,
    }, "generic-sprite-12")
    const definition = createWaterPumpEntityDefinitionStub()
    const sprite = new GenericDeviceSprite(
      "water-pump-1",
      definition,
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
//     const context = createRenderContextStub(renderHost, {
//       selectionIds: [],
//       previewIds: [],
//     }) as {
//       workspace: {
//         editor: {
//           state: {
//             viewport: {
//               gridCellPixelSize: number;
//               clientRect: { width: number; height: number };
//               center: { x: number; y: number };
//               displayRotation: 0;
//             };
//           };
//           queries: {
//             resolveLogisticsDraftState: () => undefined;
//             getEntityById: (entityId: string) => {
//               id: string;
//               definitionId: string;
//               position: { x: number; y: number };
//               rotation: 0;
//             } | null;
//           };
//         };
//       };
//     }
//     context.workspace.editor.state.viewport = {
//       gridCellPixelSize: WORLD_GRID_CELL_PIXEL_SIZE,
//       clientRect: { width: 1000, height: 1000 },
//       center: { x: 0, y: 0 },
//       displayRotation: 0,
//     }
//     context.workspace.editor.queries.getEntityById = (entityId: string) =>
//       entityId === "water-pump-1"
//         ? {
//             id: "water-pump-1",
//             definitionId: definition.id,
//             position: { x: 0, y: 0 },
//             rotation: 0,
//           }
//         : null
//
    const context = createRenderContextStub(renderHost, { selectionIds: [], previewIds: [] });
    renderHost.scene.view.actions.setViewportClientRect({ left: 0, top: 0, width: 1000, height: 1000 });

    sprite.syncLayout({
      x: 468,
      y: 500,
      width: 80,
      height: 48,
      rotation: 0,
    }, context as never)

    await flushMicrotasks(8)

    const labelRoot = resolveDeviceLabelRoot(entityLayer)
    const icon = labelRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const text = labelRoot?.children?.[1] as RenderedTextSnapshot | undefined

    expect(labelRoot?.visible).toBe(true)
    expect(icon?.x).toBe(524)
    expect(text?.x).toBe(524)
    expect(text?.style.wordWrapWidth).toBeCloseTo(42.24)
  })

  it("keeps the white-shadow top-view avatar and black unoutlined text when simplified device icons are enabled", async () => {
    const resolvedTexture = createLoadedTextureMock("blueprint-device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("blueprint-mask-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BLUEPRINT_BODY_KEY]: resolvedTexture,
      [BLUEPRINT_MASK_KEY]: resolvedMaskTexture,
      [TOP_VIEW_AVATAR_KEY]: createLoadedTextureMock("top-view-avatar"),
    }, {
      gameUseBlueprintStyleDeviceImages: true,
      gameShowDeviceIcons: true,
      gameShowDeviceNames: true,
    }, "generic-sprite-13")
    const sprite = new GenericDeviceSprite(
      "dummy-entity-1",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 96,
      height: 96,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    await flushMicrotasks(8)

    const labelRoot = resolveDeviceLabelRoot(entityLayer)
    const icon = labelRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const text = labelRoot?.children?.[1] as RenderedTextSnapshot | undefined

    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(TOP_VIEW_AVATAR_KEY)
    expect(labelRoot?.visible).toBe(true)
    expect(icon?.visible).toBe(true)
    expect(icon?.x).toBeLessThan(text?.x ?? 0)
    expect(icon?.y).toBe(text?.y)
    expect(text?.visible).toBe(true)
// AI-REMOVED 2026-11-12:
// Reason: 显示名称使用正式 i18n，旧翻译桩固定 Storage。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
//     expect(text?.text).toBe("Storage")
    expect(text?.text).toBe("Protocol Stash")
    expect(text?.style.fill).toBe(0x111111)
    expect(text?.style.stroke).toBeUndefined()
    expect(text?.style.dropShadow).toBeUndefined()
  })

  it("keeps label sizes fixed and stacks labels that exceed the device width", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")
    const resolvedTopViewAvatarTexture = createLoadedTextureMock("top-view-avatar")

    const smallEntityLayer = createLayerStub()
    const smallOverlayLayer = createLayerStub()
    const largeEntityLayer = createLayerStub()
    const largeOverlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
      [TOP_VIEW_AVATAR_KEY]: resolvedTopViewAvatarTexture,
    }, {
      gameShowDeviceIcons: true,
      gameShowDeviceNames: true,
    }, "generic-sprite-14")
    const smallSprite = new GenericDeviceSprite(
      "dummy-entity-small",
      createEntityDefinitionStub(),
      renderHost as never,
    )
    const largeSprite = new GenericDeviceSprite(
      "dummy-entity-large",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    smallSprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: smallEntityLayer as never,
      overlay: smallOverlayLayer as never,
    })
    largeSprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: largeEntityLayer as never,
      overlay: largeOverlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    })

    // 32px 对应 2x2 供电桩当前的渲染基准尺寸。
    smallSprite.syncLayout({
      x: 0,
      y: 0,
      width: 32,
      height: 32,
      rotation: 0,
    }, context)
    largeSprite.syncLayout({
      x: 0,
      y: 0,
      width: 96,
      height: 96,
      rotation: 0,
    }, context)

    await flushMicrotasks(8)

    const smallLabelRoot = resolveDeviceLabelRoot(smallEntityLayer)
    const largeLabelRoot = resolveDeviceLabelRoot(largeEntityLayer)
    const smallIcon = smallLabelRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const largeIcon = largeLabelRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const smallText = smallLabelRoot?.children?.[1] as RenderedTextSnapshot | undefined
    const largeText = largeLabelRoot?.children?.[1] as RenderedTextSnapshot | undefined

    expect(smallIcon).toMatchObject({
      width: 14,
      height: 14,
    })
    expect(largeIcon).toMatchObject({
      width: 14,
      height: 14,
    })
    expect(smallText?.style.fontSize).toBe(8)
    expect(largeText?.style.fontSize).toBe(8)
    expect(smallIcon?.x).toBe(smallText?.x)
    expect(smallIcon?.y).toBeLessThan(smallText?.y ?? 0)
    expect(largeIcon?.x).toBeLessThan(largeText?.x ?? 0)
    expect(largeIcon?.y).toBe(largeText?.y)
  })

  it("does not draw labels for pipe-family devices even when settings enable them", async () => {
    const resolvedTexture = createLoadedTextureMock("pipe-device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("pipe-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [PIPE_BODY_KEY]: resolvedTexture,
      [PIPE_MASK_KEY]: resolvedMaskTexture,
      [PIPE_TOP_VIEW_AVATAR_KEY]: createLoadedTextureMock("pipe-avatar"),
    }, {
      gameShowDeviceIcons: true,
      gameShowDeviceNames: true,
    }, "generic-sprite-15")
    const sprite = new GenericDeviceSprite(
      "pipe-device-1",
      createPipeEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 48,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    await flushMicrotasks(8)

    const labelRoot = resolveDeviceLabelRoot(entityLayer)
    expect(labelRoot?.visible).toBe(false)
    expect(renderHost.textureManager.getTexture).not.toHaveBeenCalledWith(PIPE_TOP_VIEW_AVATAR_KEY)
  })

  it("does not draw labels for logistics devices even when settings enable them", async () => {
    const resolvedTexture = createLoadedTextureMock("logistics-device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("logistics-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [LOGISTICS_BODY_KEY]: resolvedTexture,
      [LOGISTICS_MASK_KEY]: resolvedMaskTexture,
      [LOGISTICS_TOP_VIEW_AVATAR_KEY]: createLoadedTextureMock("logistics-avatar"),
    }, {
      gameShowDeviceIcons: true,
      gameShowDeviceNames: true,
    }, "generic-sprite-16")
    const sprite = new GenericDeviceSprite(
      "logistics-device-1",
      createBeltLogisticsEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 48,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    await flushMicrotasks(8)

    const labelRoot = resolveDeviceLabelRoot(entityLayer)
    expect(labelRoot?.visible).toBe(false)
    expect(renderHost.textureManager.getTexture).not.toHaveBeenCalledWith(LOGISTICS_TOP_VIEW_AVATAR_KEY)
  })

  it("forces blueprint textures and scanline preview for logistics preview devices", async () => {
    const defaultTexture = createLoadedTextureMock("logistics-default-texture")
    const defaultMaskTexture = createLoadedTextureMock("logistics-default-mask-texture")
    const blueprintTexture = createLoadedTextureMock("logistics-blueprint-texture")
    const blueprintMaskTexture = createLoadedTextureMock("logistics-blueprint-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [LOGISTICS_BODY_KEY]: defaultTexture,
      [LOGISTICS_MASK_KEY]: defaultMaskTexture,
      [LOGISTICS_BLUEPRINT_BODY_KEY]: blueprintTexture,
      [LOGISTICS_BLUEPRINT_MASK_KEY]: blueprintMaskTexture,
    }, undefined, "generic-sprite-17")
    const sprite = new GenericDeviceSprite(
      "logistics-preview-device",
      createBeltLogisticsEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: ["logistics-preview-device", "other-preview-device"],
    })

    sprite.syncLayout(createBeltLayout(), context)
    await flushMicrotasks(8)
    sprite.syncLayout(createBeltLayout(), context)

    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(LOGISTICS_BLUEPRINT_BODY_KEY)
    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(LOGISTICS_BLUEPRINT_MASK_KEY)
    expect(resolveEntitySprite(entityLayer)?.texture).toBe(blueprintTexture)

    const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
      children?: unknown[];
    } | undefined
    const previewEffectRoot = overlayRoot?.children?.[0] as {
      visible?: boolean;
      children?: unknown[];
    } | undefined
    const scanlineTiling = previewEffectRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const previewMask = previewEffectRoot?.children?.[1] as RenderedSpriteSnapshot | undefined

    expect(previewEffectRoot?.visible).toBe(true)
    expect(previewEffectRoot?.children).toHaveLength(4)
    expect(previewMask?.texture).toBe(blueprintMaskTexture)
    // AI-CORRECTION 2026-10-06: 强制蓝图预览与全局蓝图模式一致，扫描线直接覆盖一格布局。
    expect(scanlineTiling?.mask).toBeNull()
    expect(scanlineTiling?.width).toBe(createBeltLayout().width)
    expect(scanlineTiling?.height).toBe(createBeltLayout().height)

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: ["logistics-preview-device"],
      activeTool: "move",
      moveKind: "batch",
    }))

    const selectionEffectRoot = overlayRoot?.children?.[1] as {
      visible?: boolean;
    } | undefined
    expect(previewEffectRoot?.visible).toBe(false)
    expect(selectionEffectRoot?.visible).toBe(true)
  })

  it.each([
    {
      family: "belt",
      definition: createBeltLogisticsEntityDefinitionStub(),
      bodyKey: LOGISTICS_BODY_KEY,
      maskKey: LOGISTICS_MASK_KEY,
      suppressBelts: true,
      suppressPipes: false,
      expectedTint: 0xFFD54A,
    },
    {
      family: "pipe",
      definition: createPipeAdmissionEntityDefinitionStub(),
      bodyKey: "device-sprite-item_pipe_admission",
      maskKey: "device-masks-item_pipe_admission",
      suppressBelts: false,
      suppressPipes: true,
      expectedTint: 0x448AFF,
    },
  ])("renders $family accessory suppression as a full-cell tinted scanline", async ({
    definition,
    bodyKey,
    maskKey,
    suppressBelts,
    suppressPipes,
    expectedTint,
  }) => {
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [bodyKey]: createLoadedTextureMock(`${definition.id}-body`),
      [maskKey]: createLoadedTextureMock(`${definition.id}-mask`),
    }, undefined, "generic-sprite-18")
    const sprite = new GenericDeviceSprite(
      `${definition.id}-entity`,
      definition,
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
      suppressBelts,
      suppressPipes,
    })
    sprite.syncLayout(createBeltLayout(), context)
    await flushMicrotasks(8)
    sprite.syncLayout(createBeltLayout(), context)

    const previewEffectRoot = resolvePreviewEffectRoot(overlayLayer)
    const scanlineTiling = previewEffectRoot?.children?.[0] as RenderedSpriteSnapshot | undefined

    expect(resolveEntitySprite(entityLayer)?.visible).toBe(false)
    expect(resolveDeviceLabelRoot(entityLayer)?.visible).toBe(false)
    expect(previewEffectRoot?.visible).toBe(true)
    expect(scanlineTiling).toMatchObject({
      x: 26,
      y: 36,
      width: 32,
      height: 32,
      rotation: 0,
      visible: true,
      tint: expectedTint,
      mask: null,
    })
  })

  it("loads only the generated belt sprite texture through BeltSprite", async () => {
    const beltBodyKey = "device-sprite-belt_straight_1x1"
    const beltMaskKey = "device-masks-belt_straight_1x1"
    const resolvedTexture = createLoadedTextureMock("belt-device-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [beltBodyKey]: resolvedTexture,
    }, undefined, "generic-sprite-19")
    const sprite = new BeltSprite(
      "belt-entity-1",
      createBeltEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 10,
      y: 20,
      width: 32,
      height: 32,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    expect(renderHost.textureManager.getLogisticsStatic).toHaveBeenCalledWith("belt/straight")
    expect(renderHost.textureManager.getTexture).not.toHaveBeenCalledWith(beltMaskKey)
    expect(resolveEntitySprite(entityLayer)).toMatchObject({ texture: Texture.EMPTY, visible: false })

    await flushMicrotasks(8)

    expect(overlayLayer.addChild).toHaveBeenCalledTimes(1)

    const entityRoot = entityLayer.addChild.mock.calls[0]?.[0] as {
      children?: unknown[];
    } | undefined

    expect(entityRoot).toBeDefined()

    if (!entityRoot) {
      throw new Error("Expected BeltSprite to attach an entity root container.")
    }

    const renderedSprite = entityRoot.children?.[0] as RenderedSpriteSnapshot | undefined

    expect(renderedSprite).toMatchObject({
      texture: resolvedTexture,
      visible: true,
      x: 26,
      y: 36,
      width: 32,
      height: 32,
      rotation: Math.PI * 1.5,
      tint: 0xffffff,
    })
  })

  it("loads only the generated pipe sprite texture through PipeSprite", async () => {
    const resolvedTexture = createLoadedTextureMock("pipe-device-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [PIPE_BODY_KEY]: resolvedTexture,
      "texture-pipe_straight_1x1_liquid": resolvedTexture,
    }, undefined, "generic-sprite-20")
    const sprite = new PipeSprite(
      "pipe-entity-1",
      createPipeEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 10,
      y: 20,
      width: 32,
      height: 32,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    expect(renderHost.textureManager.getLogisticsStatic).toHaveBeenCalledWith("pipe/empty/straight/10")
    expect(renderHost.textureManager.getTexture).not.toHaveBeenCalledWith(PIPE_MASK_KEY)

    await flushMicrotasks(8)

    expect(overlayLayer.addChild).toHaveBeenCalledTimes(1)
    expect(resolveEntitySprite(entityLayer)).toMatchObject({
      texture: resolvedTexture,
      visible: true,
      x: 26,
      y: 36,
      width: 32,
      height: 32,
      rotation: Math.PI * 1.5,
      tint: 0xffffff,
    })
  })

  it("uses a single precomposed sprite for filled straight pipes", async () => {
    const resolvedTexture = createLoadedTextureMock("pipe-device-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [PIPE_BODY_KEY]: resolvedTexture,
      "texture-pipe_straight_1x1_liquid": resolvedTexture,
    }, undefined, "generic-sprite-21")
// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
//     const getPipeFluidItemId = vi.fn(() => "item_liquid_water")
    renderHost.scene.workspace.editor = renderHost.scene.editor;
    const simulation = createSimulationHost(renderHost.scene.workspace, { workerMode: "runtime" });
    cleanups.push(simulation.dispose);
    renderHost.input = { ...renderHost.input, simulation };
    const getPipeFluidItemId = vi.spyOn(simulation.queries, "getPipeFluidItemId");
    const sprite = new PipeSprite(
      "pipe-entity-2",
      createPipeEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 10,
      y: 20,
      width: 40,
      height: 40,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      materialEntities: new Map([["pipe-entity-2", { kind: "pipe", shape: "straight", fluidItemId: "item_liquid_water", rotation: 270, start: 0, support: true, marker: true }]]),
      selectionIds: [],
      previewIds: [],
      // AI-REMOVED 2026-11-12:
// Reason: 材质帧已是绘制层输入；不再构造假仿真查询或 Registry。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// getPipeFluidItemId,

      // AI-REMOVED 2026-11-12:
// Reason: 材质帧已是绘制层输入；不再构造假仿真查询或 Registry。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// isPipeDeviceSlotOccupied: () => true,

      // AI-REMOVED 2026-11-12:
// Reason: 材质帧已是绘制层输入；不再构造假仿真查询或 Registry。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// itemDefinitions: [{
//         id: "item_liquid_water",
//         nameKey: "registry.item.item_liquid_water.name",
//         iconId: "item_liquid_water",
//         displayOrder: 10000,
//         tags: ["liquid"],
//         fluidColors: { body: "#5c9fe0", skin: "#52b1d1", skin2: "#07243a", splash: "#afe7ee" },
//       }],

    }))

    await flushMicrotasks(8)

    expect(getPipeFluidItemId).not.toHaveBeenCalled()
    expect(renderHost.textureManager.getLogisticsStatic).toHaveBeenCalledWith("pipe/empty/straight/11")
    // 贴图方案：bead 填满整个格子，Alpha 通道约束内腔形状
    // AI-CORRECTION 2026-09-10: 三维管道改用完整合成图，不再单独绘制 bead。
    expect(resolveEntitySprite(entityLayer)).toMatchObject({
      visible: true,
      x: 30,
      y: 40,
      width: 40,
      height: 40,
      rotation: Math.PI * 1.5,
      tint: 0xffffff,
    })
  })

  it("uses a precomposed colored corner without an extra fluid sprite", async () => {
    const resolvedTexture = createLoadedTextureMock("pipe-device-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-pipe_turn_cw_1x1": resolvedTexture,
      "texture-pipe_turn_cw_1x1_liquid": resolvedTexture,
    }, undefined, "generic-sprite-22")
    const sprite = new PipeSprite(
      "pipe-turn-entity-1",
      createPipeTurnEntityDefinitionStub("pipe_turn_cw_1x1"),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 10,
      y: 20,
      width: 40,
      height: 40,
      rotation: 90,
    }, createRenderContextStub(renderHost, {
      materialEntities: new Map([["pipe-turn-entity-1", { kind: "pipe", shape: "left", fluidItemId: "item_liquid_acid", rotation: 90, start: 0, support: true, marker: true }]]),
      selectionIds: [],
      previewIds: [],
      // AI-REMOVED 2026-11-12:
// Reason: 材质帧已是绘制层输入；不再构造假仿真查询或 Registry。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// getPipeFluidItemId: () => "item_liquid_acid",

      // AI-REMOVED 2026-11-12:
// Reason: 材质帧已是绘制层输入；不再构造假仿真查询或 Registry。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// isPipeDeviceSlotOccupied: () => true,

      // AI-REMOVED 2026-11-12:
// Reason: 材质帧已是绘制层输入；不再构造假仿真查询或 Registry。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// itemDefinitions: [{
//         id: "item_liquid_acid",
//         nameKey: "registry.item.item_liquid_acid.name",
//         iconId: "item_liquid_acid",
//         displayOrder: 10000,
//         tags: ["liquid"],
//         fluidColors: { body: "#ffeea0", skin: "#ffd200", skin2: "#89462d", splash: "#ffebbb" },
//       }],

    }))

    await flushMicrotasks(8)

    // 贴图方案：bead 填满整个格子，弯管贴图自带 L 形内腔 Alpha
    // AI-CORRECTION 2026-09-10: 转角同样由完整合成图绘制。
    expect(resolveEntitySprite(entityLayer)).toMatchObject({
      visible: true,
      x: 30,
      y: 40,
      width: 40,
      height: 40,
      rotation: Math.PI,
      tint: 0xffffff,
    })
  })

  // AI-REMOVED 2026-09-14:
  // Reason: Renderer 测试状态不再携带 RGB 字符串，测试物品也不再声明颜色 tag。
  // Trigger: LogisticsMaterialEntityState 改为 fluidItemId，Registry 改为 fluidColors。
  // Evidence: 管道静态图只表示空管，颜色由渲染边界根据物品 ID 查询。
  // Replacement: 上方两个填充管道用例中的 fluidItemId、fluidColors 与 pipe/empty 断言。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // materialEntities: new Map([["pipe-entity-2", { kind: "pipe", shape: "straight", color: "82d6ff", rotation: 270, start: 0, support: true, marker: true }]])
  // tags: ["liquid", "liquid_color:#82d6ff"]
  // expect(renderHost.textureManager.getLogisticsStatic).toHaveBeenCalledWith("pipe/82d6ff/straight/11")
  // materialEntities: new Map([["pipe-turn-entity-1", { kind: "pipe", shape: "left", color: "d97a1f", rotation: 90, start: 0, support: true, marker: true }]])
  // tags: ["liquid", "liquid_color:#d97a1f"]

  it("loads blueprint body and mask textures when simplified device icons are enabled", async () => {
    const resolvedTexture = createLoadedTextureMock("blueprint-device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("blueprint-device-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BLUEPRINT_BODY_KEY]: resolvedTexture,
      [BLUEPRINT_MASK_KEY]: resolvedMaskTexture,
    }, {
      gameUseBlueprintStyleDeviceImages: true,
    }, "generic-sprite-23")
    const sprite = new GenericDeviceSprite(
      "dummy-blueprint-entity",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })
    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 90,
    }, createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    await flushMicrotasks(8)

    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(BLUEPRINT_BODY_KEY)
    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(BLUEPRINT_MASK_KEY)
    expect(resolveEntitySprite(entityLayer)?.texture).toBe(resolvedTexture)

    const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
      children?: unknown[];
    } | undefined
    const previewEffectRoot = overlayRoot?.children?.[0] as {
      children?: unknown[];
    } | undefined
    const previewMask = previewEffectRoot?.children?.[1] as RenderedSpriteSnapshot | undefined

    expect(previewMask?.texture).toBe(resolvedMaskTexture)
  })

  it("keeps simplified scanlines while distinguishing preview focus from related devices", async () => {
    const resolvedTexture = createLoadedTextureMock("blueprint-device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("blueprint-device-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BLUEPRINT_BODY_KEY]: resolvedTexture,
      [BLUEPRINT_MASK_KEY]: resolvedMaskTexture,
    }, {
      gameUseBlueprintStyleDeviceImages: true,
    }, "generic-sprite-24")
    const sprite = new GenericDeviceSprite(
      "dummy-blueprint-preview",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: ["dummy-blueprint-preview"],
    })
    // AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// Object.assign(context.workspace, {
//       app: createRenderContextAppStub(renderHost),
//     })


    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 0,
    }, context)

    await flushMicrotasks(8)

    expect(sprite.isVisualSyncInvalidated()).toBe(true)

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 0,
    }, context)

    expect(sprite.isVisualSyncInvalidated()).toBe(false)

    await flushMicrotasks(8)

    const previewEffectRoot = resolvePreviewEffectRoot(overlayLayer)
    const scanlineTiling = previewEffectRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const previewBorderGraphics = previewEffectRoot?.children?.[3] as {
      strokeCalls?: unknown[];
    } | undefined

    expect(previewEffectRoot?.visible).toBe(true)
    expect(scanlineTiling).toMatchObject({
      visible: true,
      x: 40,
      y: 40,
      width: 48,
      height: 32,
      tint: 0x666666,
      mask: null,
      texture: {
        id: "/textures/scanline-45deg-50opacity.webp",
      },
    })
    expect(previewBorderGraphics?.strokeCalls).toContainEqual({
      width: 2,
      color: 0xffa500,
    })

    const relatedContext = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    })
    // AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// Object.assign(relatedContext.workspace, {
//       app: createRenderContextAppStub(renderHost),
//     })

    Object.assign(relatedContext, {
      rangeInteractionVisualState: {
        visibleRangeKeys: new Set<string>(),
        highlightedEntityIds: new Set(["dummy-blueprint-preview"]),
      },
    })

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 0,
    }, relatedContext)

    const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
      children?: Array<{ visible?: boolean; children?: RenderedSpriteSnapshot[] }>;
    } | undefined
    const selectionEffectRoot = resolveSelectionEffectRoot(overlayLayer)
    const relatedScanlineTiling = selectionEffectRoot?.children?.[0] as RenderedSpriteSnapshot | undefined

    expect(previewEffectRoot?.visible).toBe(false)
    expect(selectionEffectRoot?.visible).toBe(true)
    expect(relatedScanlineTiling).toMatchObject({
      visible: true,
      tint: 0x666666,
      mask: null,
      texture: { id: "/textures/scanline-45deg-50opacity.webp" },
    })
    expect(overlayRoot?.children).toHaveLength(3)
  })

  it("uses the blueprint footprint rectangle itself for simplified marquee selection", async () => {
    const resolvedTexture = createLoadedTextureMock("blueprint-device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("blueprint-device-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BLUEPRINT_BODY_KEY]: resolvedTexture,
      [BLUEPRINT_MASK_KEY]: resolvedMaskTexture,
    }, {
      gameUseBlueprintStyleDeviceImages: true,
    }, "generic-sprite-25")
    const sprite = new GenericDeviceSprite(
      "dummy-blueprint-marquee",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      marqueeIds: ["dummy-blueprint-marquee"],
      previewIds: [],
    })
    // AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// const app = createRenderContextAppStub(renderHost)

    // AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// Object.assign(app.state, { activeTool: "marquee" })
renderHost.scene.canvas.state.activeTool = "marquee";
    // AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// Object.assign(context.workspace, { app })


    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 0,
    }, context)

    await flushMicrotasks(8)

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 0,
    }, context)

    await flushMicrotasks(8)

    const selectionEffectRoot = resolveSelectionEffectRoot(overlayLayer)
    const selectionTiling = selectionEffectRoot?.children?.[0] as RenderedSpriteSnapshot | undefined

    expect(selectionEffectRoot?.visible).toBe(true)
    expect(selectionTiling).toMatchObject({
      visible: true,
      x: 40,
      y: 40,
      width: 48,
      height: 32,
      tint: 0xffffff,
      mask: null,
      texture: {
        id: "/textures/blueprint-overlay-tile.webp",
      },
    })
  })

  it("reloads the generic device textures after the simplified icon setting changes", async () => {
    const defaultTexture = createLoadedTextureMock("device-texture")
    const defaultMaskTexture = createLoadedTextureMock("device-mask-texture")
    const blueprintTexture = createLoadedTextureMock("blueprint-device-texture")
    const blueprintMaskTexture = createLoadedTextureMock("blueprint-device-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: defaultTexture,
      [MASK_KEY]: defaultMaskTexture,
      [BLUEPRINT_BODY_KEY]: blueprintTexture,
      [BLUEPRINT_MASK_KEY]: blueprintMaskTexture,
    }, undefined, "generic-sprite-26")
    const sprite = new GenericDeviceSprite(
      "dummy-entity-toggle",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    })

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 90,
    }, context)

    await flushMicrotasks(8)

    expect(resolveEntitySprite(entityLayer)?.texture).toBe(defaultTexture)

    renderHost.scene.app.internalState.settings.gameUseBlueprintStyleDeviceImages = true

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 90,
    }, context)

    await flushMicrotasks(8)

    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(BLUEPRINT_BODY_KEY)
    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(BLUEPRINT_MASK_KEY)
    expect(resolveEntitySprite(entityLayer)?.texture).toBe(blueprintTexture)

    const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
      children?: unknown[];
    } | undefined
    const previewEffectRoot = overlayRoot?.children?.[0] as {
      children?: unknown[];
    } | undefined
    const previewMask = previewEffectRoot?.children?.[1] as RenderedSpriteSnapshot | undefined

    expect(previewMask?.texture).toBe(blueprintMaskTexture)
  })

  it("reloads belt textures after the simplified icon setting changes", async () => {
    const defaultTexture = createLoadedTextureMock("belt-device-texture")
    const blueprintTexture = createLoadedTextureMock("belt-blueprint-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-belt_straight_1x1": defaultTexture,
      "blueprint-sprite-belt_straight_1x1": blueprintTexture,
    }, undefined, "generic-sprite-27")
    const sprite = new BeltSprite(
      "belt-entity-style-toggle",
      createBeltEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    })

    sprite.syncLayout(createBeltLayout(), context)

    await flushMicrotasks(8)

    expect(resolveEntitySprite(entityLayer)?.texture).toBe(defaultTexture)

    renderHost.scene.app.internalState.settings.gameUseBlueprintStyleDeviceImages = true

    sprite.syncLayout(createBeltLayout(), context)

    await flushMicrotasks(8)

    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith("blueprint-sprite-belt_straight_1x1")
    expect(resolveEntitySprite(entityLayer)?.texture).toBe(blueprintTexture)
  })

  it("uses the muted light-theme tint for single selection, preview, and logistics head", async () => {
    const resolvedTexture = createLoadedTextureMock("belt-device-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-belt_straight_1x1": resolvedTexture,
    }, undefined, "generic-sprite-28")
    const sprite = new BeltSprite(
      "belt-entity-2",
      createBeltEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    await flushMicrotasks(4)

    const mutedLightTint = resolveAppThemeColorNumber(
      AYU_LIGHT_THEME,
      AYU_LIGHT_THEME.renderer.dedicatedLogisticFocusTintColorKey,
    )

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: ["belt-entity-2"],
      previewIds: [],
    }))
    expect(resolveEntitySprite(entityLayer)?.tint).toBe(mutedLightTint)

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: ["belt-entity-2"],
    }))
    expect(resolveEntitySprite(entityLayer)?.tint).toBe(mutedLightTint)

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
      logisticsHeadIds: ["belt-entity-2"],
    }))
    expect(resolveEntitySprite(entityLayer)?.tint).toBe(mutedLightTint)
  })

  it("uses the preview blue tint for multi selection", async () => {
    const resolvedTexture = createLoadedTextureMock("belt-device-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-belt_straight_1x1": resolvedTexture,
    }, undefined, "generic-sprite-29")
    const sprite = new BeltSprite(
      "belt-entity-3",
      createBeltEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    await flushMicrotasks(4)

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: ["belt-entity-3", "other-entity"],
      previewIds: [],
    }))

    expect(resolveEntitySprite(entityLayer)?.tint).toBe(resolveAppThemeColorNumber(
      AYU_LIGHT_THEME,
      AYU_LIGHT_THEME.renderer.worldPreviewRectFillColorKey,
    ))
  })

  it("keeps the static fallback opaque and applies the selection tint", async () => {
    const resolvedTexture = createLoadedTextureMock("pipe-device-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-pipe_straight_1x1": resolvedTexture,
      "texture-pipe_straight_1x1_liquid": resolvedTexture,
    }, undefined, "generic-sprite-30")
    const sprite = new PipeSprite(
      "pipe-entity-3",
      createPipeEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    await flushMicrotasks(4)

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
    }))

    expect(resolveEntitySprite(entityLayer)).toMatchObject({
      alpha: 1,
      tint: 0xffffff,
    })

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: ["pipe-entity-3", "other-entity"],
      previewIds: [],
    }))

    expect(resolveEntitySprite(entityLayer)).toMatchObject({
      alpha: 1,
      tint: resolveAppThemeColorNumber(
        AYU_LIGHT_THEME,
        AYU_LIGHT_THEME.renderer.worldPreviewRectFillColorKey,
      ),
    })
  })

  it("uses the preview blue tint for marquee candidates before apply", async () => {
    const resolvedTexture = createLoadedTextureMock("belt-device-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-belt_straight_1x1": resolvedTexture,
    }, undefined, "generic-sprite-31")
    const sprite = new BeltSprite(
      "belt-entity-marquee",
      createBeltEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    await flushMicrotasks(4)

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
      marqueeIds: ["belt-entity-marquee"],
    }))

    expect(resolveEntitySprite(entityLayer)?.tint).toBe(resolveAppThemeColorNumber(
      AYU_LIGHT_THEME,
      AYU_LIGHT_THEME.renderer.worldPreviewRectFillColorKey,
    ))
  })

  it("falls back to the ordinary tint when reverse marquee suppresses selection", async () => {
    const resolvedTexture = createLoadedTextureMock("belt-device-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-belt_straight_1x1": resolvedTexture,
    }, undefined, "generic-sprite-32")
    const sprite = new BeltSprite(
      "belt-entity-reverse-marquee",
      createBeltEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    await flushMicrotasks(4)

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: ["belt-entity-reverse-marquee"],
      previewIds: [],
      reverseMarqueeIds: ["belt-entity-reverse-marquee"],
    }))

    expect(resolveEntitySprite(entityLayer)?.tint).toBe(0xffffff)
  })

  it("uses the renderer focus tint for preview and logistics head under the dark theme", async () => {
    const resolvedTexture = createLoadedTextureMock("belt-device-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-belt_straight_1x1": resolvedTexture,
    }, undefined, "generic-sprite-33")
    const sprite = new BeltSprite(
      "belt-entity-4",
      createBeltEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    await flushMicrotasks(4)

    const darkFocusTint = resolveAppThemeColorNumber(
      AYU_DARK_THEME,
      AYU_DARK_THEME.renderer.dedicatedLogisticFocusTintColorKey,
    )

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: ["belt-entity-4"],
      theme: AYU_DARK_THEME,
    }))
    expect(resolveEntitySprite(entityLayer)?.tint).toBe(darkFocusTint)

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
      logisticsHeadIds: ["belt-entity-4"],
      theme: AYU_DARK_THEME,
    }))
    expect(resolveEntitySprite(entityLayer)?.tint).toBe(darkFocusTint)
  })

  it("shows a masked solid white overlay for preview devices", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
    }, undefined, "generic-sprite-34")
    const sprite = new GenericDeviceSprite(
      "dummy-preview-entity",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
//     const context = {
//       theme: AYU_LIGHT_THEME,
//       workspace: {
//         editor: {
//           state: {
//             viewport: {
//               gridSize: 1,
//               gridCellPixelSize: WORLD_GRID_CELL_PIXEL_SIZE,
//             },
//             collections: {
//               [EntityCollectionType.selection]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.marquee]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.reverseMarquee]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.preview]: {
//                 contains: (entityId: string) => entityId === "dummy-preview-entity",
//               },
//               [EntityCollectionType.ghost]: {
//                 contains: () => false,
//               },
//             },
//           },
//         },
//       } as never,
//       logisticsPortOccupancy: null,
//       suppressBelts: false,
//       suppressPipes: false,
//       time: {
//         nowMs: 1000,
//         deltaMs: 16.67,
//       },
//     }
    const context = createRenderContextStub(renderHost, { selectionIds: [], previewIds: ["dummy-preview-entity"] });

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 90,
    }, context)

    await flushMicrotasks(8)

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 90,
    }, context)

    const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
      children?: unknown[];
    } | undefined

    expect(overlayRoot).toBeDefined()

    if (!overlayRoot) {
      throw new Error("Expected GenericDeviceSprite to attach an overlay root container.")
    }

    const previewEffectRoot = overlayRoot.children?.[0] as {
      visible?: boolean;
      children?: unknown[];
    } | undefined

    // 2026-06-14: flowGlowEffectRoot 已移除，overlay children 从 4 降为 3
    expect(overlayRoot.children).toHaveLength(3)
    expect(previewEffectRoot?.visible).toBe(true)

    const scanlineTiling = previewEffectRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const previewMask = previewEffectRoot?.children?.[1] as RenderedSpriteSnapshot | undefined

    expect(previewEffectRoot?.children).toHaveLength(4)
    expect(previewMask).toMatchObject({
      x: 40,
      y: 40,
      width: 32,
      height: 48,
      rotation: Math.PI / 2,
      roundPixels: true,
      texture: {
        id: "device-mask-texture",
      },
    })
    expect(scanlineTiling?.tint).toBe(0xffffff)
    expect(scanlineTiling?.mask).toBe(previewMask)
  })

  it.each([1, 2])("uses the blueprint overlay for a %i-device batch move preview", async (previewCount) => {
    const resolvedTexture = createLoadedTextureMock("batch-move-device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("batch-move-device-mask-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
    }, undefined, "generic-sprite-35")
    const sprite = new GenericDeviceSprite(
      "batch-move-preview-entity",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: previewCount === 1
        ? ["batch-move-preview-entity"]
        : ["batch-move-preview-entity", "second-batch-move-preview-entity"],
      activeTool: "move",
      moveKind: "batch",
    })

    sprite.syncLayout(createBeltLayout(), context)
    await flushMicrotasks(8)
    sprite.syncLayout(createBeltLayout(), context)
    await flushMicrotasks(8)

    const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
      children?: Array<{ visible?: boolean; strokeCalls?: unknown[] }>;
    } | undefined

    expect(overlayRoot?.children?.[0]?.visible).toBe(false)
    expect(overlayRoot?.children?.[1]?.visible).toBe(true)
    expect(overlayRoot?.children?.some((child) => child.strokeCalls?.length)).toBe(false)

    const selectionEffectRoot = overlayRoot?.children?.[1] as {
      children?: RenderedSpriteSnapshot[];
    } | undefined
    expect(selectionEffectRoot?.children?.[0]).toMatchObject({
      tint: 0xffffff,
      texture: { id: "/textures/blueprint-overlay-tile.webp" },
    })
  })

  it.each([1, 2])("uses the blueprint overlay for %i selected devices in marquee mode", async (selectionCount) => {
    const entityId = "marquee-selected-device"
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: createLoadedTextureMock("marquee-selected-device-texture"),
      [MASK_KEY]: createLoadedTextureMock("marquee-selected-device-mask"),
    }, undefined, "generic-sprite-36")
    const sprite = new GenericDeviceSprite(entityId, createEntityDefinitionStub(), renderHost as never)

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: selectionCount === 1 ? [entityId] : [entityId, "second-marquee-selected-device"],
      previewIds: [],
      activeTool: "marquee",
    })
    sprite.syncLayout(createBeltLayout(), context)
    await flushMicrotasks(8)
    sprite.syncLayout(createBeltLayout(), context)
    await flushMicrotasks(8)

    const selectionEffectRoot = resolveSelectionEffectRoot(overlayLayer)
    const selectionTiling = selectionEffectRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
      children?: Array<{ strokeCalls?: unknown[] }>;
    } | undefined
    expect(selectionEffectRoot?.visible).toBe(true)
    expect(overlayRoot?.children?.some((child) => child.strokeCalls?.length)).toBe(false)
    expect(selectionTiling).toMatchObject({
      tint: 0xffffff,
      texture: { id: "/textures/blueprint-overlay-tile.webp" },
    })

    sprite.syncLayout(createBeltLayout(), createRenderContextStub(renderHost, {
      selectionIds: [entityId],
      previewIds: [],
      activeTool: "select",
    }))
    expect(overlayRoot?.children?.find((child) => child.strokeCalls)?.strokeCalls).toContainEqual({
      width: 2,
      color: 0xffa500,
    })
  })

  it("uses the preview-mask key result even when it resolves to the body texture", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture-fallback")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedTexture,
    }, undefined, "generic-sprite-37")
    const sprite = new GenericDeviceSprite(
      "dummy-preview-entity-fallback",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
//     const context = {
//       theme: AYU_LIGHT_THEME,
//       workspace: {
//         editor: {
//           state: {
//             viewport: {
//               gridSize: 1,
//               gridCellPixelSize: WORLD_GRID_CELL_PIXEL_SIZE,
//             },
//             collections: {
//               [EntityCollectionType.selection]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.marquee]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.reverseMarquee]: {
//                 contains: () => false,
//               },
//               [EntityCollectionType.preview]: {
//                 contains: (entityId: string) => entityId === "dummy-preview-entity-fallback",
//               },
//               [EntityCollectionType.ghost]: {
//                 contains: () => false,
//               },
//             },
//           },
//         },
//       } as never,
//       logisticsPortOccupancy: null,
//       suppressBelts: false,
//       suppressPipes: false,
//       time: {
//         nowMs: 1000,
//         deltaMs: 16.67,
//       },
//     }
    const context = createRenderContextStub(renderHost, { selectionIds: [], previewIds: ["dummy-preview-entity-fallback"] });

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 90,
    }, context)

    await flushMicrotasks()

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 32,
      rotation: 90,
    }, context)

    const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
      children?: unknown[];
    } | undefined

    expect(overlayRoot).toBeDefined()

    if (!overlayRoot) {
      throw new Error("Expected GenericDeviceSprite to attach an overlay root container.")
    }

    const previewEffectRoot = overlayRoot.children?.[0] as {
      children?: unknown[];
    } | undefined
    const previewMask = previewEffectRoot?.children?.[1] as RenderedSpriteSnapshot | undefined

    expect(previewMask?.texture).toMatchObject({
      id: "device-texture-fallback",
    })
  })

  // AI-REMOVED 2026-06-14:
  // Reason: 边缘流光特效已移除，对应测试不再适用
  // Trigger: 用户需求"不再做流光特效"
  // Replacement: None
  // Risk: Low
  // Human Review: Not Required
  //
  // Original code:
  // it("scales the single-selection flow glow border width from the longest side and clamps it", async () => {
  //   ... (77 lines of test code omitted)
  // })

  it("draws solid input and output port chevrons for the only selected device", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")
    const solidInputTexture = createLoadedTextureMock("solid-input-texture")
    const solidOutputTexture = createLoadedTextureMock("solid-output-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
      [SOLID_INPUT_KEY]: solidInputTexture,
      [SOLID_OUTPUT_KEY]: solidOutputTexture,
      [LIQUID_INPUT_KEY]: createLoadedTextureMock("liquid-input-texture"),
      [LIQUID_OUTPUT_KEY]: createLoadedTextureMock("liquid-output-texture"),
    }, undefined, "generic-sprite-38")
    const sprite = new GenericDeviceSprite(
      "selected-device",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: ["selected-device"],
      previewIds: [],
    })

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 48,
      rotation: 0,
    }, context)

    await flushMicrotasks(8)

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 48,
      rotation: 0,
    }, context)

    await flushMicrotasks(8)

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 48,
      rotation: 0,
    }, context)

    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(SOLID_INPUT_KEY)
    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(SOLID_OUTPUT_KEY)
    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(LIQUID_INPUT_KEY)
    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(LIQUID_OUTPUT_KEY)

    const portOverlayRoot = resolvePortOverlayRoot(overlayLayer)
    expect(portOverlayRoot?.visible).toBe(true)
    expect(portOverlayRoot?.children).toHaveLength(6)

    const firstInputChevron = portOverlayRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
    const firstOutputChevron = portOverlayRoot?.children?.[3] as RenderedSpriteSnapshot | undefined

    expect(firstInputChevron).toMatchObject({
      x: 24,
      y: 80,
      width: 16,
      height: 16,
      rotation: Math.PI,
      roundPixels: true,
      visible: true,
      texture: solidInputTexture,
    })
    expect(firstOutputChevron).toMatchObject({
      x: 24,
      y: 16,
      width: 16,
      height: 16,
      rotation: 0,
      roundPixels: true,
      visible: true,
      texture: solidOutputTexture,
    })
  })

  it("does not draw port chevrons for ChevronHidden devices even when selected", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
    }, undefined, "generic-sprite-39")
    const sprite = new GenericDeviceSprite(
      "hidden-chevron-device",
      {
        ...createEntityDefinitionStub(),
        tags: ["ChevronHidden"],
      },
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: ["hidden-chevron-device"],
      previewIds: [],
    })

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 48,
      rotation: 0,
    }, context)

    await flushMicrotasks(8)

    const portOverlayRoot = resolvePortOverlayRoot(overlayLayer)
    expect(portOverlayRoot?.visible).toBe(false)
    expect(portOverlayRoot?.children).toHaveLength(0)
    expect(renderHost.textureManager.getTexture).not.toHaveBeenCalledWith(SOLID_INPUT_KEY)
    expect(renderHost.textureManager.getTexture).not.toHaveBeenCalledWith(SOLID_OUTPUT_KEY)
  })

  it("draws a liquid port chevron for the only preview device after rotation", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")
    const liquidInputTexture = createLoadedTextureMock("liquid-input-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
      [SOLID_INPUT_KEY]: createLoadedTextureMock("solid-input-texture"),
      [SOLID_OUTPUT_KEY]: createLoadedTextureMock("solid-output-texture"),
      [LIQUID_INPUT_KEY]: liquidInputTexture,
      [LIQUID_OUTPUT_KEY]: createLoadedTextureMock("liquid-output-texture"),
    }, undefined, "generic-sprite-40")
    const sprite = new GenericDeviceSprite(
      "preview-device",
      createLiquidInputEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: ["preview-device"],
    })

    sprite.syncLayout({
      x: 10,
      y: 20,
      width: 64,
      height: 96,
      rotation: 90,
    }, context)

    await flushMicrotasks(8)

    sprite.syncLayout({
      x: 10,
      y: 20,
      width: 64,
      height: 96,
      rotation: 90,
    }, context)

    await flushMicrotasks(8)

    sprite.syncLayout({
      x: 10,
      y: 20,
      width: 64,
      height: 96,
      rotation: 90,
    }, context)

    const portOverlayRoot = resolvePortOverlayRoot(overlayLayer)
    expect(portOverlayRoot?.visible).toBe(true)
    expect(portOverlayRoot?.children).toHaveLength(1)

    const liquidChevron = portOverlayRoot?.children?.[0] as RenderedSpriteSnapshot | undefined

    expect(liquidChevron).toMatchObject({
      x: 34,
      y: 124,
      width: 16,
      height: 16,
      rotation: Math.PI,
      roundPixels: true,
      visible: true,
      texture: liquidInputTexture,
    })
  })

  it("未起笔时按场景物流类型切换水泵出口的箭头与红叉", async () => {
    const arrow = createLoadedTextureMock("liquid-output-texture")
    const cross = createLoadedTextureMock("port-cross-texture")
    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = runInAction(() => createRenderHostStub({
      "device-sprite-item_port_water_pump_1": createLoadedTextureMock("water-pump-texture"),
      "device-masks-item_port_water_pump_1": createLoadedTextureMock("water-pump-mask-texture"),
      [SOLID_INPUT_KEY]: createLoadedTextureMock("solid-input-texture"),
      [SOLID_OUTPUT_KEY]: createLoadedTextureMock("solid-output-texture"),
      [LIQUID_INPUT_KEY]: createLoadedTextureMock("liquid-input-texture"),
      [LIQUID_OUTPUT_KEY]: arrow,
      "texture-port-cross": cross,
    }, undefined, "generic-sprite-41"))
    const definition = renderHost.scene.workspace.registry.queries.findEntityDefinition("water_pump_1")!
    const sprite = new GenericDeviceSprite("water-pump", definition, renderHost as never)
    cleanups.push(() => sprite.destroy())
    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = runInAction(() => createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
      activeTool: "logistics-placement",
    }))
    const state = renderHost.scene.canvas.state.runtime.logisticsPlacement
    runInAction(() => { state.kind = "belt" })
    const layout = { x: 80, y: 50, width: 160, height: 96, rotation: 0 as const }
    const visibleTextures = () => (resolvePortOverlayRoot(overlayLayer)?.children as RenderedSpriteSnapshot[])
      .filter(({ visible }) => visible)
      .map(({ texture }) => texture)

    expect(renderHost.input.source.queries.resolveLogisticsDraftState()).toBeNull()
    sprite.syncLayout(layout, context)
    await flushMicrotasks(8)
    sprite.syncLayout(layout, context)
    await flushMicrotasks(8)
    sprite.syncLayout(layout, context)
    expect(visibleTextures()).toEqual([cross])

    runInAction(() => { state.kind = "pipe" })
    sprite.syncLayout(layout, context)
    await flushMicrotasks(8)
    sprite.syncLayout(layout, context)
    expect(visibleTextures()).toEqual([arrow])
  })

  it("anchors water pump port chevrons to the footprint when the sprite is larger than the footprint", async () => {
    const resolvedTexture = createLoadedTextureMock("water-pump-texture")
    const resolvedMaskTexture = createLoadedTextureMock("water-pump-mask-texture")
    const liquidOutputTexture = createLoadedTextureMock("liquid-output-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      "device-sprite-item_port_water_pump_1": resolvedTexture,
      "device-masks-item_port_water_pump_1": resolvedMaskTexture,
      [SOLID_INPUT_KEY]: createLoadedTextureMock("solid-input-texture"),
      [SOLID_OUTPUT_KEY]: createLoadedTextureMock("solid-output-texture"),
      [LIQUID_INPUT_KEY]: createLoadedTextureMock("liquid-input-texture"),
      [LIQUID_OUTPUT_KEY]: liquidOutputTexture,
    }, undefined, "generic-sprite-41")
    const sprite = new GenericDeviceSprite(
      "water-pump",
      createWaterPumpEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: ["water-pump"],
    })

    const cases = [
      {
        layout: { x: 80, y: 50, width: 160, height: 96, rotation: 0 as const },
        expected: { x: 256, y: 98, rotation: Math.PI / 2 },
      },
      {
        layout: { x: 80, y: 50, width: 96, height: 160, rotation: 90 as const },
        expected: { x: 128, y: 226, rotation: Math.PI },
      },
      {
        layout: { x: 80, y: 50, width: 160, height: 96, rotation: 180 as const },
        expected: { x: 64, y: 98, rotation: (Math.PI * 3) / 2 },
      },
      {
        layout: { x: 80, y: 50, width: 96, height: 160, rotation: 270 as const },
        expected: { x: 128, y: 34, rotation: 0 },
      },
    ]

    for (let index = 0; index < cases.length; index += 1) {
      const item = cases[index]!

      sprite.syncLayout(item.layout, context)
      await flushMicrotasks(8)
      sprite.syncLayout(item.layout, context)
      await flushMicrotasks(8)
      sprite.syncLayout(item.layout, context)

      const portOverlayRoot = resolvePortOverlayRoot(overlayLayer)
      const liquidChevron = portOverlayRoot?.children?.[0] as RenderedSpriteSnapshot | undefined

      expect(liquidChevron, `rotation=${item.layout.rotation}`).toMatchObject({
        x: item.expected.x,
        y: item.expected.y,
        width: 32,
        height: 32,
        rotation: item.expected.rotation,
        roundPixels: true,
        visible: true,
        texture: liquidOutputTexture,
      })
    }
  })

  it("does not draw port chevrons when selection contains multiple devices", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
    }, undefined, "generic-sprite-42")
    const sprite = new GenericDeviceSprite(
      "multi-selected-device",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    sprite.syncLayout({
      x: 16,
      y: 24,
      width: 48,
      height: 48,
      rotation: 0,
    }, createRenderContextStub(renderHost, {
      selectionIds: ["multi-selected-device", "other-device"],
      previewIds: [],
    }))

    await flushMicrotasks(8)

    const portOverlayRoot = resolvePortOverlayRoot(overlayLayer)
    expect(portOverlayRoot?.visible).toBe(false)
    expect(portOverlayRoot?.children).toHaveLength(0)
    expect(renderHost.textureManager.getTexture).not.toHaveBeenCalledWith(SOLID_INPUT_KEY)
  })

  it("reloads port chevron textures when screen profile switches from desktop to mobile", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")
    const desktopSolidInput = createLoadedTextureMock("desktop-solid-input")
    const desktopSolidOutput = createLoadedTextureMock("desktop-solid-output")
    const mobileSolidInput = createLoadedTextureMock("mobile-solid-input")
    const mobileSolidOutput = createLoadedTextureMock("mobile-solid-output")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
      [SOLID_INPUT_KEY]: desktopSolidInput,
      [SOLID_OUTPUT_KEY]: desktopSolidOutput,
      "texture-solid-port-chevron-input-mobile": mobileSolidInput,
      "texture-solid-port-chevron-output-mobile": mobileSolidOutput,
      [LIQUID_INPUT_KEY]: createLoadedTextureMock("liquid-input-texture"),
      [LIQUID_OUTPUT_KEY]: createLoadedTextureMock("liquid-output-texture"),
      "texture-liquid-port-chevron-input-mobile": createLoadedTextureMock("liq-input-mobile"),
      "texture-liquid-port-chevron-output-mobile": createLoadedTextureMock("liq-output-mobile"),
    }, undefined, "generic-sprite-43")

    const sprite = new GenericDeviceSprite(
      "switching-device",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    // 第一轮：desktop
    const desktopContext = createRenderContextStub(renderHost, {
      selectionIds: ["switching-device"],
      previewIds: [],
      deviceClass: "desktop",
    })
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, desktopContext)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, desktopContext)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, desktopContext)

    // 验证请求了 desktop 版纹理
    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(SOLID_INPUT_KEY)
    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith(SOLID_OUTPUT_KEY)

    const getTexture = renderHost.textureManager.getTexture as ReturnType<typeof vi.fn>
    getTexture.mockClear()

    // 第二轮：mobile — 需触发重载
    const mobileContext = createRenderContextStub(renderHost, {
      selectionIds: ["switching-device"],
      previewIds: [],
      deviceClass: "mobile",
    })

    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, mobileContext)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, mobileContext)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, mobileContext)

    // 验证重新请求了 -mobile 后缀的纹理
    expect(getTexture).toHaveBeenCalledWith("texture-solid-port-chevron-input-mobile")
    expect(getTexture).toHaveBeenCalledWith("texture-solid-port-chevron-output-mobile")

    // 验证端口 overlay 仍然可见、子节点数量正确
    const portOverlayRoot = resolvePortOverlayRoot(overlayLayer)
    expect(portOverlayRoot?.visible).toBe(true)
    expect(portOverlayRoot?.children).toHaveLength(6)
  })

  it("reloads port cross texture when screen profile switches from desktop to mobile", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")
    const desktopCross = createLoadedTextureMock("desktop-cross-texture")
    const mobileCross = createLoadedTextureMock("mobile-cross-texture")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
      [SOLID_INPUT_KEY]: createLoadedTextureMock("solid-input-texture"),
      [SOLID_OUTPUT_KEY]: createLoadedTextureMock("solid-output-texture"),
      [LIQUID_INPUT_KEY]: createLoadedTextureMock("liquid-input-texture"),
      [LIQUID_OUTPUT_KEY]: createLoadedTextureMock("liquid-output-texture"),
      "texture-port-cross": desktopCross,
      "texture-port-cross-mobile": mobileCross,
    }, undefined, "generic-sprite-44")

    const sprite = new GenericDeviceSprite(
      "cross-switching-device",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    // desktop 轮：logistics-placement 模式下对不匹配端口绘制红叉
    const desktopContext = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
      deviceClass: "desktop",
      activeTool: "logistics-placement",
    })
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, desktopContext)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, desktopContext)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, desktopContext)

    expect(renderHost.textureManager.getTexture).toHaveBeenCalledWith("texture-port-cross")

    const getTexture = renderHost.textureManager.getTexture as ReturnType<typeof vi.fn>
    getTexture.mockClear()

    // mobile 轮
    const mobileContext = createRenderContextStub(renderHost, {
      selectionIds: [],
      previewIds: [],
      deviceClass: "mobile",
      activeTool: "logistics-placement",
    })

    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, mobileContext)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, mobileContext)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, mobileContext)

    expect(getTexture).toHaveBeenCalledWith("texture-port-cross-mobile")
  })

  it("skips port chevron texture reload when deviceClass does not change", async () => {
    const resolvedTexture = createLoadedTextureMock("device-texture")
    const resolvedMaskTexture = createLoadedTextureMock("device-mask-texture")
    const desktopSolidInput = createLoadedTextureMock("desktop-solid-input")
    const desktopSolidOutput = createLoadedTextureMock("desktop-solid-output")

    const entityLayer = createLayerStub()
    const overlayLayer = createLayerStub()
    const renderHost = createRenderHostStub({
      [BODY_KEY]: resolvedTexture,
      [MASK_KEY]: resolvedMaskTexture,
      [SOLID_INPUT_KEY]: desktopSolidInput,
      [SOLID_OUTPUT_KEY]: desktopSolidOutput,
      [LIQUID_INPUT_KEY]: createLoadedTextureMock("liquid-input-texture"),
      [LIQUID_OUTPUT_KEY]: createLoadedTextureMock("liquid-output-texture"),
    }, undefined, "generic-sprite-45")

    const sprite = new GenericDeviceSprite(
      "same-variant-device",
      createEntityDefinitionStub(),
      renderHost as never,
    )

    sprite.attach({
      background: {} as never,
      entityLow: {} as never,
      entityHigh: {} as never,
      logisticsBelt: {} as never,
      logisticsPipe: {} as never,
      draft: {} as never,
      entity: entityLayer as never,
      overlay: overlayLayer as never,
    })

    const context = createRenderContextStub(renderHost, {
      selectionIds: ["same-variant-device"],
      previewIds: [],
      deviceClass: "desktop",
    })

    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, context)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, context)
    await flushMicrotasks(8)
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, context)

    const firstCallCount = (renderHost.textureManager.getTexture as ReturnType<typeof vi.fn>).mock.calls.length

    // 第二轮：不切换 context，再次 sync 不应触发新的纹理请求
    sprite.syncLayout({ x: 16, y: 24, width: 48, height: 48, rotation: 0 }, context)
    await flushMicrotasks(8)

    const secondCallCount = (renderHost.textureManager.getTexture as ReturnType<typeof vi.fn>).mock.calls.length
    expect(secondCallCount).toBe(firstCallCount)
  })
})

function createPortDefaults(
  kind: ItemDomainFlags,
  roundRobinSeed = 0,
) {
  return {
    acceptRule: {
      base: { kind: "domain" as const, flags: kind },
      exclude: [],
    },
    // AI-REMOVED 2026-06-12:
    // Reason: PortDefinition.count per-tick 限流字段已删除。
    // Trigger: 用户要求删除 per tick count。
    // Evidence: 通用端口 fixture 不应继续生成旧 count 字段。
    // Replacement: None.
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // count: "unlimited" as const,
    priorityGroup: 5,
    roundRobinSeed,
  }
}

function createSlotDefaults() {
  return {
    lock: null,
    initialItemType: null,
    initialCount: 0,
    ignoreStock: false,
    // AI-REMOVED 2026-06-06:
    // Reason: StorageSlotDefinition 不再包含 submitMode / submitIntervalSeconds。
    // Trigger: 用户要求 submit mode 机制彻底删除。
    // Evidence: src/domain/registry/types/entity-definition.ts 已删除槽位提交字段。
    // Replacement: None in this domain slot stub.
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // submitMode: "never" as const,
    // submitIntervalSeconds: null,
  }
}

function createEntityDefinitionStub(): EntityDefinition {
  return {
    id: "storager_1",
    nameKey: "registry.entity.storager_1.name",
    spriteId: "item_port_storager_1",
    iconPath: "device-icons/item_port_storager_1.webp",
    footprint: { width: 3, height: 3 },
    uiGroup: "warehouse",
    displayOrder: 100,
    tags: [],
    requiresPower: false,
    powerDemand: 5,
    inspectors: [],
    placementBehaviors: [],
    portGroups: [
      {
        id: "item_input",
        kind: ItemDomainFlag.Solid,
        isPipe: false,
        direction: "input",
        ports: [0, 1, 2].map((x) => ({
          id: `in_s_${x}`,
          localCellX: x,
          localCellY: 2,
          edge: "SOUTH",
          ...createPortDefaults(ItemDomainFlag.Solid, x),
        })),
      },
      {
        id: "item_output",
        kind: ItemDomainFlag.Solid,
        isPipe: false,
        direction: "output",
        ports: [0, 1, 2].map((x) => ({
          id: `out_n_${x}`,
          localCellX: x,
          localCellY: 0,
          edge: "NORTH",
          ...createPortDefaults(ItemDomainFlag.Solid, x),
        })),
      },
    ],
    storageSlotGroups: Array.from({ length: 6 }, (_, index) => ({
      id: `storage_slot_${index + 1}`,
      kind: ItemDomainFlag.Solid,
      // AI-REMOVED 2026-05-17:
      // Reason: StorageSlotGroupDefinition.role 已删除，继续保留会破坏类型检查。
      // Trigger: REQ-078 验收运行全仓 typecheck 时暴露旧测试 helper 仍写 role。
      // Evidence: src/domain/registry/types/entity-definition.ts 已用 AI-CORRECTION 标注 role 字段删除。
      // Replacement: portStorageBindings 绑定输入/输出端口方向。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // role: "bidirectional",
      slots: [
        {
          id: "slot_1",
          capacity: 50,
          itemFilter: "type" as const,
          itemFilterType: ItemDomainFlag.Solid,
          ...createSlotDefaults(),
        },
      ],
    })),
    recipeChannels: [],
    portStorageBindings: Array.from({ length: 6 }, (_, index) => [
      {
        id: `bind_item_input_${index + 1}`,
        portGroupId: "item_input",
        storageSlotGroupId: `storage_slot_${index + 1}`,
      },
      {
        id: `bind_item_output_${index + 1}`,
        portGroupId: "item_output",
        storageSlotGroupId: `storage_slot_${index + 1}`,
      },
    ]).flat(),
  }
}

function createLiquidInputEntityDefinitionStub(): EntityDefinition {
  return {
    ...createEntityDefinitionStub(),
    id: "filling_pd_mc_1_liquid",
    nameKey: "registry.entity.filling_pd_mc_1_liquid.name",
    footprint: { width: 6, height: 4 },
    portGroups: [
      {
        id: "fluid_input",
        kind: FluidDomain,
        isPipe: true,
        direction: "input",
        ports: [
          {
            id: "in_e_2",
            localCellX: 5,
            localCellY: 2,
            edge: "EAST",
            ...createPortDefaults(FluidDomain),
          },
        ],
      },
    ],
    storageSlotGroups: [
      {
        id: "fluid_input_buffer",
        kind: FluidDomain,
        // AI-REMOVED 2026-05-17:
        // Reason: StorageSlotGroupDefinition.role 已删除，继续保留会破坏类型检查。
        // Trigger: REQ-078 验收运行全仓 typecheck 时暴露旧测试 helper 仍写 role。
        // Evidence: src/domain/registry/types/entity-definition.ts 已用 AI-CORRECTION 标注 role 字段删除。
        // Replacement: portStorageBindings 绑定输入端口方向。
        // Risk: Low
        // Human Review: Required
        //
        // Original code:
        // role: "input",
        slots: [
          {
            id: "input_fluid_slot",
            capacity: 50,
            itemFilter: "type",
            itemFilterType: ItemDomainFlag.Liquid,
            ...createSlotDefaults(),
          },
        ],
      },
    ],
    portStorageBindings: [
      {
        id: "bind_fluid_input",
        portGroupId: "fluid_input",
        storageSlotGroupId: "fluid_input_buffer",
      },
    ],
  }
}

function createWaterPumpEntityDefinitionStub(): EntityDefinition {
  return {
    ...createEntityDefinitionStub(),
    id: "water_pump_1",
    nameKey: "registry.entity.water_pump_1.name",
    spriteId: "item_port_water_pump_1",
    footprint: { width: 3, height: 3 },
    spriteOffset: {
      topView: { x: -2, y: 0, width: 5, height: 3 },
    },
    portGroups: [
      {
        id: "fluid_output",
        kind: FluidDomain,
        isPipe: true,
        direction: "output",
        ports: [
          {
            id: "out_e_1",
            localCellX: 2,
            localCellY: 1,
            edge: "EAST",
            ...createPortDefaults(FluidDomain),
          },
        ],
      },
    ],
    storageSlotGroups: [
      {
        id: "fluid_output_buffer",
        kind: FluidDomain,
        slots: [
          {
            id: "output_fluid_slot",
            capacity: 50,
            itemFilter: "type",
            itemFilterType: ItemDomainFlag.Liquid,
            ...createSlotDefaults(),
          },
        ],
      },
    ],
    portStorageBindings: [
      {
        id: "bind_fluid_output",
        portGroupId: "fluid_output",
        storageSlotGroupId: "fluid_output_buffer",
      },
    ],
  }
}

function createBeltEntityDefinitionStub(): EntityDefinition {
  return {
    ...createEntityDefinitionStub(),
    id: "belt_straight_1x1",
    nameKey: "registry.entity.belt_straight_1x1.name",
    spriteId: "belt_straight_1x1",
    footprint: { width: 1, height: 1 },
    uiGroup: "hidden",
  }
}

function createPipeEntityDefinitionStub(): EntityDefinition {
  return {
    ...createEntityDefinitionStub(),
    id: "pipe_straight_1x1",
    nameKey: "registry.entity.pipe_straight_1x1.name",
    spriteId: "pipe_straight_1x1",
    footprint: { width: 1, height: 1 },
    uiGroup: "hidden",
    tags: [],
  }
}

function createPipeTurnEntityDefinitionStub(spriteId: "pipe_turn_cw_1x1" | "pipe_turn_ccw_1x1"): EntityDefinition {
  return {
    ...createPipeEntityDefinitionStub(),
    id: spriteId,
    nameKey: `registry.entity.${spriteId}.name`,
    spriteId,
  }
}

function createBeltLogisticsEntityDefinitionStub(): EntityDefinition {
  return {
    ...createEntityDefinitionStub(),
    id: "log_splitter",
    nameKey: "registry.entity.log_splitter.name",
    spriteId: "item_log_splitter",
    footprint: { width: 1, height: 1 },
    uiGroup: "beltLogistics",
    tags: [],
  }
}

function createPipeAdmissionEntityDefinitionStub(): EntityDefinition {
  return {
    ...createEntityDefinitionStub(),
    id: "pipe_admission",
    nameKey: "registry.entity.pipe_admission.name",
    spriteId: "item_pipe_admission",
    footprint: { width: 1, height: 1 },
    uiGroup: "pipeLogistics",
    tags: [],
  }
}

// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// function createRenderContextStub(options: {
//   materialEntities?: ReadonlyMap<string, LogisticsMaterialEntityState>;
//   selectionIds: readonly string[];
//   previewIds: readonly string[];
//   marqueeIds?: readonly string[];
//   reverseMarqueeIds?: readonly string[];
//   logisticsHeadIds?: readonly string[];
//   theme?: typeof AYU_LIGHT_THEME;
//   getPipeFluidItemId?: (deviceId: string) => string | null;
//   isPipeDeviceSlotOccupied?: (deviceId: string) => boolean;
//   itemDefinitions?: Array<{
//     id: string;
//     nameKey: string;
//     iconId: string;
//     displayOrder: number;
//     tags: string[];
//     fluidColors?: {
//       body: string;
//       skin: string;
//       skin2?: string;
//       splash?: string;
//     };
//   }>;
//   deviceClass?: "desktop" | "tablet" | "mobile";
//   activeTool?: string;
//   moveKind?: "ordinary" | "batch" | null;
//   suppressBelts?: boolean;
//   suppressPipes?: boolean;
// }) {
//   const workspace: Record<string, unknown> = {
//     registry: {
//       itemDefinitions: options.itemDefinitions ?? [],
//       queries: createRegistryContract().queries,
//     },
//     editor: {
//       state: {
//         viewport: {
//           gridSize: 1,
//           gridCellPixelSize: WORLD_GRID_CELL_PIXEL_SIZE,
//         },
//         collections: {
//           [EntityCollectionType.selection]: createCollectionStub(options.selectionIds),
//           [EntityCollectionType.marquee]: createCollectionStub(options.marqueeIds ?? []),
//           [EntityCollectionType.reverseMarquee]: createCollectionStub(options.reverseMarqueeIds ?? []),
//           [EntityCollectionType.preview]: createCollectionStub(options.previewIds),
//           [EntityCollectionType.ghost]: createCollectionStub([]),
//           [EntityCollectionType.logisticsHead]: createCollectionStub(options.logisticsHeadIds ?? []),
//         },
//       },
//       queries: { resolveLogisticsDraftState: () => undefined },
//     },
//     simulation: {
//       queries: {
//         getPipeFluidItemId: options.getPipeFluidItemId ?? (() => null),
//         isPipeDeviceSlotOccupied: options.isPipeDeviceSlotOccupied ?? (() => false),
//       },
//     },
//   }
//
//   if (
//     options.deviceClass !== undefined
//     || options.activeTool !== undefined
//     || options.moveKind !== undefined
//   ) {
//     workspace.app = {
//       state: {
//         settings: {},
//         screenProfile: {
//           deviceClass: options.deviceClass ?? "desktop",
//         },
//         activeTool: options.activeTool ?? null,
//         moveKind: options.moveKind ?? null,
//       },
//     }
//   }
//
//   return {
//     // AI-REMOVED 2026-09-10: 全场 pipeSeconds 被实体所属组 pipeFlow 替代；触发为空组停动需求，风险 Low，Human Review: Required。
//     // Original code: logisticsMaterials: { entities: options.materialEntities ?? new Map(), animationEnabled: false, beltSeconds: 0, pipeSeconds: 0 },
//     logisticsMaterials: { entities: options.materialEntities ?? new Map(), animationEnabled: false, beltSeconds: 0 },
//     theme: options.theme ?? AYU_LIGHT_THEME,
//     workspace: workspace as never,
//     logisticsPortOccupancy: null,
//     suppressBelts: options.suppressBelts ?? false,
//     suppressPipes: options.suppressPipes ?? false,
//     time: {
//       nowMs: 1000,
//       deltaMs: 16.67,
//     },
//   }
// }


// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// function createCollectionStub(entityIds: readonly string[]) {
//   return Object.assign([...entityIds], {
//     contains: (entityId: string) => entityIds.includes(entityId),
//   })
// }


function createBeltLayout() {
  return {
    x: 10,
    y: 20,
    width: 32,
    height: 32,
    rotation: 0 as const,
  }
}

function resolveEntitySprite(entityLayer: ReturnType<typeof createLayerStub>) {
  const entityRoot = entityLayer.addChild.mock.calls[0]?.[0] as {
    children?: unknown[];
  } | undefined

  return entityRoot?.children?.[0] as RenderedSpriteSnapshot | undefined
}

// AI-REMOVED 2026-09-10:
// Reason: 三维管道已取消独立 bead，测试直接验证完整合成图。
// Trigger: 用户要求最低静态渲染开销。
// Evidence: PipeSprite 由场景材质状态选择完整 Sprite。
// Replacement: resolveEntitySprite
// Risk: Low
// Human Review: Required
// Original code:
// function resolvePipeBeadSprite(entityLayer: ReturnType<typeof createLayerStub>) {
//   const entityRoot = entityLayer.addChild.mock.calls[0]?.[0] as {
//     children?: unknown[];
//   } | undefined
//
//   return entityRoot?.children?.[1] as RenderedSpriteSnapshot | undefined
// }

function resolveDeviceLabelRoot(entityLayer: ReturnType<typeof createLayerStub>) {
  const entityRoot = entityLayer.addChild.mock.calls[0]?.[0] as {
    children?: unknown[];
  } | undefined

  return entityRoot?.children?.[1] as {
    visible?: boolean;
    children?: unknown[];
  } | undefined
}

function resolvePreviewEffectRoot(overlayLayer: ReturnType<typeof createLayerStub>) {
  const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
    children?: unknown[];
  } | undefined

  return overlayRoot?.children?.[0] as {
    visible?: boolean;
    children?: unknown[];
  } | undefined
}

function resolveSelectionEffectRoot(overlayLayer: ReturnType<typeof createLayerStub>) {
  const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
    children?: unknown[];
  } | undefined

  return overlayRoot?.children?.[1] as {
    visible?: boolean;
    children?: unknown[];
  } | undefined
}

function resolvePortOverlayRoot(overlayLayer: ReturnType<typeof createLayerStub>) {
  const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
    children?: unknown[];
  } | undefined

  return overlayRoot?.children?.[2] as {
    visible?: boolean;
    children?: unknown[];
  } | undefined
}

// AI-REMOVED 2026-06-14:
// Reason: 边缘流光特效已移除，无对应 Graphics 对象可查询
// Trigger: 用户需求"不再做流光特效"
// Replacement: None；测试 "scales the single-selection flow glow border width" 已同步删除
// Risk: Low
// Human Review: Not Required
//
// Original code:
// function resolveFlowGlowBorderGraphics(overlayLayer: ReturnType<typeof createLayerStub>) {
//   const overlayRoot = overlayLayer.addChild.mock.calls[0]?.[0] as {
//     children?: unknown[];
//   } | undefined
//
//   const flowGlowRoot = overlayRoot?.children?.[2] as {
//     children?: unknown[];
//   } | undefined
//
//   return flowGlowRoot?.children?.[1] as RenderedGraphicsSnapshot | undefined
// }

function createLayerStub() {
  const layer = {
    addChild: vi.fn((child: {
      parent: unknown;
    }) => {
      child.parent = layer
    }),
    removeChild: vi.fn((child: {
      parent: unknown;
    }) => {
      child.parent = null
    }),
  }

  return layer
}

// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// function createRenderHostStub(
//   textureByKey: Record<string, object>,
//   options?: {
//     gameUseBlueprintStyleDeviceImages?: boolean;
//     gameShowDeviceIcons?: boolean;
//     gameShowDeviceNames?: boolean;
//   },
// ) {
//   const getTexture = vi.fn((key: string) => {
//     const resolvedTexture = textureByKey[key]
//
//     if (resolvedTexture === undefined) {
//       return Promise.reject(new Error(`Missing texture stub for key: ${key}`))
//     }
//
//     return Promise.resolve(resolvedTexture)
//   })
//
//   return {
//     app: {
//       ticker: {
//         lastTime: 1000,
//       },
//     },
//     workspace: {
//       registry: {
//         queries: createRegistryContract().queries,
//       },
//       app: {
//         actions: {
//           translate: vi.fn((key: string) => {
//             if (key === "registry.entity.storager_1.name") {
//               return "Storage"
//             }
//
//             return key
//           }),
//         },
//         state: {
//           settings: {
//             gameUseBlueprintStyleDeviceImages: options?.gameUseBlueprintStyleDeviceImages ?? false,
//             gameShowDeviceIcons: options?.gameShowDeviceIcons ?? false,
//             gameShowDeviceNames: options?.gameShowDeviceNames ?? true,
//           },
//         },
//       },
//     },
//     textureManager: {
//       getLogisticsStatic: vi.fn((key: string) => {
//         const [kind, colorOrShape, pipeShape] = key.split("/")
//         const shape = kind === "belt" ? colorOrShape : pipeShape
//         const suffix = shape === "straight" ? "straight" : shape === "left" ? "turn_cw" : "turn_ccw"
//         return Promise.resolve(textureByKey[`device-sprite-${kind}_${suffix}_1x1`])
//       }),
//       supportsLogisticsAnimation: () => false,
//       getTexture,
//       watchTextureRecovery: vi.fn(() => () => undefined),
//     },
//   }
// }


/** 仅验证单个图标的异步加载边界；完整产物列表同步与像素显示另用真实浏览器验证。 */
function createPrimaryOutputIconFixture(textureByKey: Record<string, object>) {
  const renderHost = createRenderHostStub(textureByKey, { gameShowDeviceNames: false })
  const sprite = new GenericDeviceSprite("primary-output-device", createEntityDefinitionStub(), renderHost as never)
  const internals = sprite as unknown as {
    currentPrimaryOutputItemIds: string[];
    primaryOutputItemIconSprites: RenderedSpriteSnapshot[];
    syncPrimaryOutputItemIcon: (index: number, itemId: string, x: number, y: number, size: number) => void;
  }

  return {
    sprite,
    renderHost,
    sync(itemId: string): void {
      internals.currentPrimaryOutputItemIds = [itemId]
      internals.syncPrimaryOutputItemIcon(0, itemId, 0, 0, 32)
    },
    icon(): RenderedSpriteSnapshot {
      return internals.primaryOutputItemIconSprites[0]!
    },
  }
}

function createPendingItemTexture() {
  let resolve!: (texture: ReturnType<typeof createLoadedTextureMock>) => void
  let reject!: (error: Error) => void
  const promise = new Promise<ReturnType<typeof createLoadedTextureMock>>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

// AI-REMOVED 2026-11-12:
// Reason: 旧 Workspace 与假业务主机不符合 SceneViewInput 契约。
// Trigger: REQ-048 场景接口迁移。
// Evidence: Sprite 改读真实 source/presentation/camera，选择集合与显示设置统一来自独立会话。
// Replacement: createRenderTestScene 与版本化场景；绘制边界记录保留。
// Risk: 绘制命令不代替浏览器像素验证。
// Human Review: Required
// Original code:
// function createRenderContextAppStub(renderHost: ReturnType<typeof createRenderHostStub>) {
//   return {
//     ...renderHost.workspace.app,
//     state: {
//       ...renderHost.workspace.app.state,
//       screenProfile: {
//         deviceClass: "desktop",
//       },
//     },
//   }
// }


function createLoadedTextureMock(id: string) {
  return {
    id,
    source: {
      scaleMode: "linear",
      autoGenerateMipmaps: false,
      mipmapFilter: "nearest",
      style: {
        scaleMode: "nearest",
        mipmapFilter: "nearest",
        maxAnisotropy: 4,
        update: vi.fn(),
      },
      update: vi.fn(),
      updateMipmaps: vi.fn(),
    },
    update: vi.fn(),
  }
}

async function flushMicrotasks(iterations = 4): Promise<void> {
  for (let index = 0; index < iterations; index += 1) {
    await Promise.resolve()
  }
}

function createRenderContextStub(renderHost: ReturnType<typeof createRenderHostStub>, options: {
  materialEntities?: ReadonlyMap<string, LogisticsMaterialEntityState>;
  selectionIds: readonly string[];
  previewIds: readonly string[];
  marqueeIds?: readonly string[];
  reverseMarqueeIds?: readonly string[];
  logisticsHeadIds?: readonly string[];
  theme?: typeof AYU_LIGHT_THEME;
  deviceClass?: "desktop" | "tablet" | "mobile";
  activeTool?: ActiveTool;
  moveKind?: "ordinary" | "batch" | null;
  suppressBelts?: boolean;
  suppressPipes?: boolean;
}) {
  const { scene } = renderHost;
  for (const [collectionType, ids] of [
    [EntityCollectionType.selection, options.selectionIds],
    [EntityCollectionType.preview, options.previewIds],
    [EntityCollectionType.marquee, options.marqueeIds ?? []],
    [EntityCollectionType.reverseMarquee, options.reverseMarqueeIds ?? []],
    [EntityCollectionType.logisticsHead, options.logisticsHeadIds ?? []],
  ] as const) {
    scene.editor.actions.clearCollection(collectionType);
    for (const entityId of ids) scene.editor.actions.addToCollection({ collectionType, entityId });
    expect([...scene.editor.state.collections[collectionType]]).toEqual([...ids]);
  }
  scene.app.internalState.screenProfile = { ...scene.app.state.screenProfile, deviceClass: options.deviceClass ?? "desktop" };
  scene.canvas.state.activeTool = options.activeTool ?? "select";
  scene.canvas.state.runtime.moveEnterFrom = options.moveKind === "batch" ? "marquee" : null;
  return {
    logisticsMaterials: { entities: options.materialEntities ?? new Map(), animationEnabled: false, beltSeconds: 0 },
    theme: options.theme ?? AYU_LIGHT_THEME,
    input: renderHost.input,
    logisticsPortOccupancy: null,
    suppressBelts: options.suppressBelts ?? false,
    suppressPipes: options.suppressPipes ?? false,
    time: { nowMs: 1000, deltaMs: 16.67 },
  };
}

function createRenderHostStub(textureByKey: Record<string, object>, options?: {
  gameUseBlueprintStyleDeviceImages?: boolean;
  gameShowDeviceIcons?: boolean;
  gameShowDeviceNames?: boolean;
  registry?: RegistryContract;
  definitionId?: string;
}, fixture?: string) {
  const document = fixture === undefined ? undefined : createWorldDocumentFromBlueprint(
    loadBlueprintFromFile(`src/tests/fixtures/blueprints/collections/req048/${fixture}.schema7.json`))
  const fixtureEntity = document?.entities["dummy-entity-1"]
  if (fixtureEntity && options?.definitionId) fixtureEntity.definitionId = options.definitionId
  const scene = createRenderTestScene({ document, registry: options?.registry });
  cleanups.push(scene.dispose);
  Object.assign(scene.app.internalState.settings, {
    locale: "en-US", gamePlayDeviceAnimations: false,
    gameUseBlueprintStyleDeviceImages: options?.gameUseBlueprintStyleDeviceImages ?? false,
    gameShowDeviceIcons: options?.gameShowDeviceIcons ?? false,
    gameShowDeviceNames: options?.gameShowDeviceNames ?? true,
  });
  const getTexture = vi.fn((key: string) => {
    const resolvedTexture = textureByKey[key]
      ?? (key === "texture-scanline-45deg-50opacity" ? createLoadedTextureMock("/textures/scanline-45deg-50opacity.webp") : undefined)
      ?? (key === "texture-blueprint-overlay-tile" ? createLoadedTextureMock("/textures/blueprint-overlay-tile.webp") : undefined);
    return resolvedTexture === undefined
      ? Promise.reject(new Error(`Missing texture stub for key: ${key}`)) : Promise.resolve(resolvedTexture);
  });
  return {
    scene, input: scene.input, resources: scene.resources, invalidate: vi.fn(),
    app: { ticker: { lastTime: 1000 } },
    textureManager: {
      getReadyTexture: vi.fn<(key: string) => ReturnType<typeof createLoadedTextureMock> | undefined>(),
      getReadyLogisticsStatic: vi.fn<(key: string) => ReturnType<typeof createLoadedTextureMock> | undefined>(),
      getLogisticsStatic: vi.fn((key: string) => {
        const [kind, colorOrShape, pipeShape] = key.split("/");
        const shape = kind === "belt" ? colorOrShape : pipeShape;
        const suffix = shape === "straight" ? "straight" : shape === "left" ? "turn_cw" : "turn_ccw";
        return Promise.resolve(textureByKey[`device-sprite-${kind}_${suffix}_1x1`]);
      }),
      supportsLogisticsAnimation: () => false,
      getTexture, watchTextureRecovery: vi.fn(() => () => undefined),
    },
  };
}
