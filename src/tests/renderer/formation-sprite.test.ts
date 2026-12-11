import { readFileSync } from "node:fs";
import { Bounds, Container, Rectangle, Sprite, Text, Texture, TextureSource } from "pixi.js";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { FormationSprite, resolveBlueprintFormationCanvasRect, resolveFormationCanvasRect, resolveFormationMarkerDirection, resolveFormationPlayback } from "@/renderer/ranges/formation-sprite";
import { FormationSpriteLayer, type FormationSpriteInstance } from "@/renderer/ranges/formation-sprite-layer";
import { FormationTextures } from "@/renderer/ranges/formation-textures";
import { RenderResourceScope } from "@/renderer/texture";
import type { FormationSpriteManifest } from "@/shared/formation-sprite-assets";
import { resolveViewportRectFromWorldGridRect } from "@/shared/geometry/viewport-transform";

const formations: FormationSpriteManifest = JSON.parse(readFileSync("public/3d-top-view/formations/manifest.json", "utf8"));

describe("阵列贴图定位", () => {
  it.each([
    [0, ["north", "east", "south", "west"]],
    [90, ["east", "south", "west", "north"]],
    [180, ["south", "west", "north", "east"]],
    [270, ["west", "north", "east", "south"]],
  ] as const)("画布朝向 %s° 时将上右下左来向映射到正向绘制的四角", (rotation, corners) => {
    const incoming = ["up", "right", "down", "left"] as const;
    expect(incoming.map(direction => resolveFormationMarkerDirection(direction, rotation))).toEqual(corners);
  });

  it("让 6×6 美术画布围绕阵列的 5×5 足印均匀外扩", () => {
    expect(resolveFormationCanvasRect({ x: 20, y: 31, width: 5, height: 5 }, formations))
      .toEqual({ x: 19.5, y: 30.5, width: 6, height: 6 });
  });

  it("明四阶、晦四阶和衡二阶共用同一张出框角花图", () => {
    const { ming, hui, heng } = formations.profiles;
    expect([ming.fullAtLevel, hui.fullAtLevel, heng.fullAtLevel]).toEqual([4, 4, 2]);
    expect(hui.fullFrameOverlay).toBeTruthy();
    expect(ming.fullFrameOverlay).toBe(hui.fullFrameOverlay);
    expect(heng.fullFrameOverlay).toBe(hui.fullFrameOverlay);
  });
});

describe("蓝图阵列贴图", () => {
  it("换用另一纹理源时重建 Pixi 批次，同图集换帧时复用批次", () => {
    const stage = new Container({ isRenderGroup: true });
    const projection = stage.addChild(new Container({ isRenderGroup: true }));
    const renderGroup = projection.renderGroup!;
    const formation = new FormationSprite("phase-change", true);
    const heng = new Texture({ source: new TextureSource({ width: 32, height: 32 }) });
    const hui = new Texture({ source: new TextureSource({ width: 64, height: 32 }), frame: new Rectangle(0, 0, 32, 32) });
    const huiNextFrame = new Texture({ source: hui.source, frame: new Rectangle(32, 0, 32, 32) });

    try {
      formation.attach({
        background: stage, entity: stage, entityLow: stage, entityHigh: stage, logisticsBelt: stage,
        logisticsPipe: stage, draft: stage, overlay: stage, blueprintProjection: () => projection,
      });
      formation.updateBlueprint(heng, 32, 32);
      const body = projection.getChildByLabel("formation-body", true);
      if (!(body instanceof Sprite)) throw new Error("阵列主体未挂载到投影层");
      expect(body.parentRenderGroup).toBe(renderGroup);
      expect(body.texture).toBe(heng);

      // 模拟上一次绘制已生成批次，下一帧只处理纹理变化。
      renderGroup.structureDidChange = false;
      formation.updateBlueprint(hui, 32, 32);
      heng.destroy(true);
      expect(body.texture).toBe(hui);
      expect(renderGroup.structureDidChange).toBe(true);

      renderGroup.structureDidChange = false;
      formation.updateBlueprint(huiNextFrame, 32, 32);
      expect(body.texture).toBe(huiNextFrame);
      expect(renderGroup.structureDidChange).toBe(false);

      formation.updateBlueprint(huiNextFrame, 32, 32);
      expect(renderGroup.structureDidChange).toBe(false);
    } finally {
      formation.destroy();
      stage.destroy({ children: true });
      if (!heng.destroyed) heng.destroy(true);
      huiNextFrame.destroy();
      hui.destroy(true);
    }
  });

  it.each([0, 90, 180, 270] as const)("画布朝向 %s° 时保留完整原图，主框对齐阵列足印", displayRotation => {
    const gridRect = { x: 20, y: 31, width: 5, height: 5 };
    const projection = { displayRotation, viewportCenter: { x: 24, y: 32 },
      viewportBounds: { left: 12, top: 32, width: 720, height: 480 }, gridCellPixelSize: 27 };
    const footprint = resolveViewportRectFromWorldGridRect({ ...projection, gridRect })!;
    const canvas = resolveViewportRectFromWorldGridRect({ ...projection, gridRect: resolveBlueprintFormationCanvasRect(gridRect, displayRotation) })!;
    const scale = footprint.width / 450;

    expect(canvas.width).toBeCloseTo(504 * scale);
    expect(canvas.height).toBeCloseTo(504 * scale);
    expect(canvas.left + 25 * scale).toBeCloseTo(footprint.left);
    expect(canvas.top + 28 * scale).toBeCloseTo(footprint.top);
  });

  it.each(["ming", "hui", "heng"])("无损发布 AKEData 的 %s 原图", async visual => {
    const [original, published] = await Promise.all([
      sharp(`resources/blueprint-formations/bg_formation_magic_${visual}.png`).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
      sharp(`public/blueprint-view/formations/${visual}.webp`).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
    ]);

    expect([published.info.width, published.info.height, published.info.channels]).toEqual([504, 504, 4]);
    expect(published.info).toEqual(original.info);
    expect(published.data.equals(original.data)).toBe(true);
  });
});

describe("阵列贴图播放", () => {
  it.each(Object.entries(formations.profiles))("%s 的真实结算片段在边界前后各播放一秒", (_effect, profile) => {
    const { belowItems, aboveItems } = profile.itemLayers;
    expect(formations.schemaVersion).toBe(2);
    expect(aboveItems.frames).toHaveLength(60);
    expect(belowItems).toHaveLength(aboveItems.frames.length);
    for (const frame of belowItems) {
      const idlePage = profile.idle.pages[profile.idle.frames[frame]![0]];
      expect(idlePage).toMatch(/^formations\//);
    }
    expect(resolveFormationPlayback(profile, 0, null, false)).toEqual({ phase: "static", frame: 0 });
    expect(resolveFormationPlayback(profile, 8.999, -1.001, false).phase).toBe("static");
    expect(resolveFormationPlayback(profile, 9, -1, false)).toEqual({ phase: "transition", frame: 0 });
    expect(resolveFormationPlayback(profile, 10, 0, false)).toEqual({ phase: "transition", frame: 30 });
    expect(resolveFormationPlayback(profile, 10.999, 0.999, false))
      .toEqual({ phase: "transition", frame: aboveItems.frames.length - 1 });
    expect(resolveFormationPlayback(profile, 11, 1, false)).toEqual({ phase: "static", frame: 0 });
  });

  it.each(Object.entries(formations.profiles))("%s 的流光在墙钟 20 秒后循环", (_effect, profile) => {
    expect(resolveFormationPlayback(profile, 0, null, true)).toEqual({ phase: "idle", frame: 0 });
    expect(resolveFormationPlayback(profile, 19.999, null, true)).toEqual({ phase: "idle", frame: 239 });
    expect(resolveFormationPlayback(profile, 20, null, true)).toEqual({ phase: "idle", frame: 0 });
  });

  it("结算片段结束接回循环片段指定的帧", () => {
    const profile = formations.profiles.hui;
    expect(resolveFormationPlayback(profile, 0, null, true)).toEqual({ phase: "idle", frame: 0 });
    expect(resolveFormationPlayback(profile, 11, 1, true, 1)).toEqual({ phase: "idle", frame: 24 });
    expect(resolveFormationPlayback(profile, 11.25, 1.25, true, 1.25)).toEqual({ phase: "idle", frame: 27 });
  });
});

describe("阵列贴图层级", () => {
  it.each(["ming", "hui", "heng"] as const)("%s 仅在阵列可绘制时随外观调整层级", async visual => {
    const resources = new RenderResourceScope(vi.fn());
    const background = new Container();
    const entities = new Container();
    const logistics = new Container();
    const stage = new Container();
    const range = new Container();
    const beltEntities = new Container();
    const beltInsertion = new Container();
    const beltCargo = new Container();
    const ground = new Container();
    const blueprint = new Container();
    const foreground = new Container();
    stage.addChild(background, entities, logistics);
    background.addChild(range);
    logistics.addChild(beltEntities, beltInsertion, beltCargo);

    const groundProjection = vi.fn(() => background.addChildAt(ground, background.getChildIndex(range)));
    const blueprintProjection = vi.fn(() => logistics.addChildAt(blueprint, logistics.getChildIndex(beltInsertion)));
    const aboveBeltCargo = vi.fn(() => logistics.addChildAt(foreground, logistics.getChildIndex(beltCargo) + 1));
    const layer = new FormationSpriteLayer(resources, {
      background, entity: entities, entityLow: entities, entityHigh: entities, logisticsBelt: logistics,
      logisticsPipe: logistics, draft: entities, overlay: entities, groundProjection, blueprintProjection, aboveBeltCargo,
    });
    const fetchManifest = vi.fn(async () => new Response(JSON.stringify(formations)));
    vi.stubGlobal("fetch", fetchManifest);
    // jsdom 不测量汉字，层级用例只替换阵阶标签的排版结果。
    vi.spyOn(Text.prototype, "getLocalBounds").mockReturnValue(new Bounds(0, 0, 85, 25));
    const beginFrame = vi.spyOn(FormationTextures.prototype, "begin");
    const getTexture = vi.spyOn(FormationTextures.prototype, "get").mockReturnValue(Texture.EMPTY);
    const ctx = { displayRotation: 0 as const, viewportCenter: { x: 23, y: 33 },
      viewportBounds: { left: 0, top: 0, width: 720, height: 480 }, gridCellPixelSize: 27,
      visibleGridRect: { x: 11, y: 24, width: 24, height: 18 }, nowMs: 1000, initializeTexture: vi.fn() };
    const instance: FormationSpriteInstance = {
      key: visual, visual, gridRect: { x: 20, y: 31, width: 5, height: 5 },
      tier: 1, layoutTier: 1, incomingDirections: [], elapsedSeconds: 0, idleEnabled: false,
      settlementOffsetSeconds: null, secondsSinceSettlement: null,
    };

    try {
      layer.sync(ctx, [], false);
      layer.sync(ctx, [], true);
      expect(fetchManifest).not.toHaveBeenCalled();
      expect(beginFrame).not.toHaveBeenCalled();
      expect(getTexture).not.toHaveBeenCalled();
      expect(groundProjection).not.toHaveBeenCalled();
      expect(blueprintProjection).not.toHaveBeenCalled();
      expect(aboveBeltCargo).not.toHaveBeenCalled();

      layer.sync(ctx, [instance], true);
      expect(blueprint.children.map(root => root.label)).toEqual([`formation.${visual}.blueprintProjection`]);
      expect(logistics.children).toEqual([beltEntities, blueprint, beltInsertion, beltCargo]);
      expect(background.children).toEqual([range]);

      const notDrawable: readonly (readonly FormationSpriteInstance[])[] = [
        [],
        [{ ...instance, visual: "white" }],
        [{ ...instance, gridRect: { ...instance.gridRect, x: 200 } }],
      ];
      for (const instances of notDrawable) {
        layer.sync(ctx, instances, false);
        layer.sync(ctx, instances, true);
        expect(blueprint.children).toHaveLength(0);
      }
      expect(fetchManifest).not.toHaveBeenCalled();
      expect(groundProjection).not.toHaveBeenCalled();
      expect(aboveBeltCargo).not.toHaveBeenCalled();

      layer.sync(ctx, [instance], false);
      expect(fetchManifest).toHaveBeenCalledTimes(1);
      expect(groundProjection).not.toHaveBeenCalled();
      await resources.waitForIdle();

      layer.sync(ctx, [instance], false);
      expect(ground.children.map(root => root.label)).toEqual([`formation.${visual}.groundProjection`]);
      expect(background.children).toEqual([ground, range]);
      expect(aboveBeltCargo).not.toHaveBeenCalled();

      const { idle, itemLayers } = formations.profiles[visual];
      const [bodyPage, bodyX, bodyY, bodyWidth, bodyHeight] = idle.frames[itemLayers.belowItems[30]!]!;
      const [abovePage, aboveX, aboveY, aboveWidth, aboveHeight] = itemLayers.aboveItems.frames[30]!;
      layer.sync(ctx, [{ ...instance, settlementOffsetSeconds: 0 }], false);
      expect(getTexture).toHaveBeenCalledWith(`3d-top-view/${idle.pages[bodyPage]}`, ctx.initializeTexture,
        { index: itemLayers.belowItems[30], x: bodyX, y: bodyY, width: bodyWidth, height: bodyHeight });
      expect(getTexture).toHaveBeenCalledWith(`3d-top-view/${itemLayers.aboveItems.pages[abovePage]}`, ctx.initializeTexture,
        { index: 30, x: aboveX, y: aboveY, width: aboveWidth, height: aboveHeight });
      expect(logistics.children).toEqual([beltEntities, blueprint, beltInsertion, beltCargo, foreground]);
      expect(foreground.children.map(root => root.label)).toEqual([`formation.${visual}.aboveBeltCargo`]);
      expect([foreground.children[0]?.x, foreground.children[0]?.y])
        .toEqual([ground.children[0]?.x, ground.children[0]?.y]);
      expect(foreground.children[0]?.getChildByLabel("formation-foreground")?.visible).toBe(true);

      layer.sync(ctx, [{ ...instance, settlementOffsetSeconds: 1 }], false);
      expect(foreground.children[0]?.getChildByLabel("formation-foreground")?.visible).toBe(false);
      layer.sync(ctx, [{ ...instance, settlementOffsetSeconds: 0 }], true);
      expect(ground.children).toHaveLength(0);
      expect(foreground.children).toHaveLength(0);
      expect(blueprint.children[0]?.getChildByLabel("formation-body")?.visible).toBe(true);

      layer.sync(ctx, [], true);
      expect(blueprint.children).toHaveLength(0);
      getTexture.mockClear();
      beginFrame.mockClear();
      layer.sync(ctx, [], true);
      expect(beginFrame).not.toHaveBeenCalled();
      expect(getTexture).not.toHaveBeenCalled();
    } finally {
      layer.destroy();
      stage.destroy({ children: true });
      resources.dispose();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});
