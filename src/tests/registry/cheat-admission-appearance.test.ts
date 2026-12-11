import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { createRegistryContract } from "@/registry";

// @ts-expect-error 此脚本由 Node 直接执行，无独立类型声明。
import { DIRECT_BLUEPRINT_SPRITE_MAPPINGS } from "../../scripts/blueprint-direct-sprite-mappings.mjs";

const registry = createRegistryContract();

describe.each([
  { id: "cheat_belt_admission", topViewHeight: 64 },
  { id: "cheat_pipe_admission", topViewHeight: 192 },
])("$id 的独立外观", ({ id, topViewHeight }) => {
  it("通过设备定义加载自己的精灵和图标", async () => {
    const iconPath = `device-icons/${id}.webp`;
    expect(registry.queries.findEntityDefinition(id)).toMatchObject({ spriteId: id, iconPath });

    const iconPaths = [iconPath, `blueprint-view/avatar/${id}.webp`, `3d-top-view/avatar/${id}.webp`];
    const icons = await Promise.all(iconPaths.map(path => sharp(`public/${path}`).metadata()));
    for (const icon of icons) {
      expect(icon).toMatchObject({ format: "webp", hasAlpha: true });
    }
  });

  it("从专用源图直接发布蓝图精灵", async () => {
    const sourcePath = `resources/blueprint-direct-sprites/${id}.png`;
    const mapping = DIRECT_BLUEPRINT_SPRITE_MAPPINGS.find((entry: { spriteId: string }) => entry.spriteId === id);
    expect(mapping).toMatchObject({ repositoryAssetPath: sourcePath, trimPx: 0 });

    const [source, published] = await Promise.all([
      readRgba(sourcePath),
      readRgba(`public/blueprint-view/sprites/${id}.webp`),
    ]);
    expect(source.info).toMatchObject({ width: published.info.width, height: published.info.height });

    // WebP 可以重写全透明像素的 RGB，保留对可见颜色和透明度的比较。
    for (let offset = 0; offset < source.data.length; offset += 4) {
      if (source.data[offset + 3] !== 0 || published.data[offset + 3] !== 0) continue;
      source.data.fill(0, offset, offset + 3);
      published.data.fill(0, offset, offset + 3);
    }

    expect(source.data).toEqual(published.data);
  });

  it.each([
    { view: "blueprint-view", width: 128, height: 128 },
    { view: "3d-top-view", width: 64, height: topViewHeight },
  ])("$view 精灵与遮罩的尺寸和轮廓一致", async ({ view, width, height }) => {
    const [sprite, mask] = await Promise.all([
      readRgba(`public/${view}/sprites/${id}.webp`),
      readRgba(`public/${view}/sprite-masks/${id}.webp`),
    ]);
    expect(sprite.info).toMatchObject({ width, height });
    expect(mask.info).toMatchObject({ width, height });

    const spriteAlpha = Buffer.alloc(width * height);
    const maskCoverage = Buffer.alloc(width * height);
    for (let pixel = 0; pixel < spriteAlpha.length; pixel++) {
      spriteAlpha[pixel] = sprite.data[pixel * 4 + 3]!;
      maskCoverage[pixel] = mask.data[pixel * 4]!;
    }

    expect(spriteAlpha).toContain(0);
    expect(spriteAlpha).toContain(255);
    expect(maskCoverage).toEqual(spriteAlpha);
  });
});

function readRgba(path: string) {
  return sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
}
