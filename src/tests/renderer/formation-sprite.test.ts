import { readFileSync } from "node:fs";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { resolveBlueprintFormationCanvasRect, resolveFormationCanvasRect, resolveFormationMarkerDirection, resolveFormationPlayback } from "@/renderer/ranges/formation-sprite";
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
    expect(profile.transition.frames).toHaveLength(60);
    expect(resolveFormationPlayback(profile, 0, null, false)).toEqual({ phase: "static", frame: 0 });
    expect(resolveFormationPlayback(profile, 8.999, -1.001, false).phase).toBe("static");
    expect(resolveFormationPlayback(profile, 9, -1, false)).toEqual({ phase: "transition", frame: 0 });
    expect(resolveFormationPlayback(profile, 10, 0, false)).toEqual({ phase: "transition", frame: 30 });
    expect(resolveFormationPlayback(profile, 10.999, 0.999, false))
      .toEqual({ phase: "transition", frame: profile.transition.frames.length - 1 });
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
