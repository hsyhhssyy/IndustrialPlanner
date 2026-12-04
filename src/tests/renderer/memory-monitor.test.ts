import { TextureSource } from "pixi.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { readRenderMemoryUsage } from "@/renderer/scene/memory-monitor";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("readRenderMemoryUsage", () => {
  it("按物理像素计算图集纹理 mip 链，并去重重复 source", () => {
    vi.stubGlobal("performance", {
      memory: {
        usedJSHeapSize: 12_345,
        totalJSHeapSize: 20_000,
        jsHeapSizeLimit: 100_000,
      },
    });
    const atlasSource = new TextureSource({
      width: 64,
      height: 32,
      resolution: 2,
      format: "rgba8unorm",
      autoGenerateMipmaps: false,
      mipLevelCount: 3,
    });
    const secondSource = new TextureSource({
      width: 8,
      height: 4,
      format: "bgra8unorm",
      autoGenerateMipmaps: false,
      mipLevelCount: 1,
    });

    try {
      expect(atlasSource.pixelWidth).toBe(128);
      expect(atlasSource.pixelHeight).toBe(64);
      expect(readRenderMemoryUsage({
        managedTextures: [atlasSource, null, atlasSource, secondSource],
      })).toEqual({
        jsHeapUsedBytes: 12_345,
        // 128x64 + 64x32 + 32x16 RGBA8 atlas, plus one 8x4 BGRA8 source.
        textureBytes: 43_136,
      });
    } finally {
      atlasSource.destroy();
      secondSource.destroy();
    }
  });

  it("没有纹理系统采样能力时将显存读数标记为未知", () => {
    vi.stubGlobal("performance", { memory: { usedJSHeapSize: 123 } });

    expect(readRenderMemoryUsage(undefined)).toEqual({
      jsHeapUsedBytes: 123,
      textureBytes: null,
    });
  });

  it("遇到无法估算的纹理格式时不返回部分显存总量", () => {
    vi.stubGlobal("performance", { memory: { usedJSHeapSize: 123 } });
    const unknownFormat = new TextureSource({
      width: 16,
      height: 8,
      format: "unknown-format" as never,
    });

    try {
      expect(readRenderMemoryUsage({ managedTextures: [unknownFormat] })).toEqual({
        jsHeapUsedBytes: 123,
        textureBytes: null,
      });
    } finally {
      unknownFormat.destroy();
    }
  });

  it("浏览器不提供 JS heap 采样时返回空值", () => {
    vi.stubGlobal("performance", {});
    const source = new TextureSource({ width: 4, height: 2, format: "rgba8unorm" });

    try {
      expect(readRenderMemoryUsage({ managedTextures: [source] })).toEqual({
        jsHeapUsedBytes: null,
        textureBytes: 32,
      });
    } finally {
      source.destroy();
    }
  });
});
