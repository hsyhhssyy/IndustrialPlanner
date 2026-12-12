// @vitest-environment node
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { expect, it } from "vitest";
import {
  DEVICE_LABEL_WARNING_FRAMES,
  resolveDeviceLabelWarningLayout,
  type DeviceLabelWarningTextureKey,
} from "@/renderer/sprites/device-label-warning-layout";
import provenance from "../../../resources/device-status-icon-provenance.json";

const warningTextureKeys = Object.keys(DEVICE_LABEL_WARNING_FRAMES) as DeviceLabelWarningTextureKey[];

it.each(Object.entries(provenance.images))("%s 使用与 AKEData 原件逐像素一致的图标", async (_status, image) => {
  const bytes = await readFile(`public/${image.publishedFile}`);
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  expect(bytes.length).toBe(image.publishedSize);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(image.publishedSha256);
  expect([info.width, info.height, info.channels]).toEqual([image.width, image.height, 4]);
  expect(createHash("sha256").update(data).digest("hex")).toBe(image.rgbaSha256);
});

it.each(warningTextureKeys)("%s 的显示范围保留每个可见像素", async (textureKey) => {
  const file = textureKey.slice("texture-".length);
  const { data, info } = await sharp(`public/textures/${file}.webp`).ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  let left = info.width;
  let top = info.height;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      if (data[(y * info.width + x) * 4 + 3] === 0) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
  }
  expect(DEVICE_LABEL_WARNING_FRAMES[textureKey]).toEqual({
    x: left, y: top, width: right - left, height: bottom - top,
  });
});

it.each([7, 14, 21.875, 28])("状态图标按圆标直径 %s 等比缩放且与下方图标保持距离", (diameter) => {
  const centerY = 120;
  const gap = diameter / 7;
  const outputTop = centerY - diameter / 2;
  const power = resolveDeviceLabelWarningLayout("texture-power-disconnected", diameter, centerY, outputTop - gap);
  const powerTop = power.y - power.height / 2;
  expect(power.y + power.height / 2).toBeCloseTo(outputTop - gap);

  for (const key of warningTextureKeys) {
    const layout = resolveDeviceLabelWarningLayout(key, diameter, centerY, powerTop - gap);
    const frame = DEVICE_LABEL_WARNING_FRAMES[key];
    expect(Math.max(layout.width, layout.height)).toBeCloseTo(diameter);
    expect(layout.width / layout.height).toBeCloseTo(frame.width / frame.height);
    expect(layout.y + layout.height / 2).toBeCloseTo(powerTop - gap);
    expect(resolveDeviceLabelWarningLayout(key, diameter, centerY, null).y).toBe(centerY);
  }
});
