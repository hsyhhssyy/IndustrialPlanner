/**
 * 内存快照工具 — 由 render-scene-orchestrator 每帧驱动，
 * 每 MEMORY_LOG_INTERVAL_MS 通过 onSnapshot 回调输出一次内存快照。
 */
// AI-CORRECTION 2026-12-04: FPS/TPS 面板通过独立的只读入口取样，两种调用共用 JS 堆读取。
import type { Application, TextureSource } from "pixi.js";
import type { RenderMemoryUsage } from "@/shared/render-diagnostics";

const MEMORY_LOG_INTERVAL_MS = 10_000;

/** Chrome 专用扩展属性 */
interface ChromePerformanceMemory {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

export interface MemorySnapshot {
  timestamp: string;
  /** 距离上次快照的秒数 */
  elapsedSec: number;
  /** JS 堆已用 (MB) — Chrome only */
  jsHeapUsedMB: number | null;
  /** JS 堆总量 (MB) — Chrome only */
  jsHeapTotalMB: number | null;
  /** JS 堆上限 (MB) — Chrome only */
  jsHeapLimitMB: number | null;
  /** PixiJS renderer.texture 对象的 key 数量（粗略参考） */
  pixiTexturePoolKeys: number;
  /** 调用方注入的自定指标 */
  custom: Record<string, number>;
}

export interface MemorySnapshotCollector {
  /** 每帧调用，nowMs = Date.now()，内部判断是否满 10s 并触发 onSnapshot */
  tick(nowMs: number, customMetrics: Record<string, number>): void;
  /** 停止（重置计时，下次 tick 重新计时） */
  stop(): void;
}

export function readRenderMemoryUsage(
  textureSystem: { readonly managedTextures?: readonly (TextureSource | null)[] } | undefined,
): RenderMemoryUsage {
  const usedHeap = readChromePerformanceMemory()?.usedJSHeapSize;
  return {
    jsHeapUsedBytes: typeof usedHeap === "number" && Number.isFinite(usedHeap) && usedHeap >= 0 ? usedHeap : null,
    textureBytes: estimateTextureBytes(textureSystem?.managedTextures),
  };
}

function estimateTextureBytes(sources: readonly (TextureSource | null)[] | undefined): number | null {
  if (sources === undefined) return null;

  const counted = new Set<number>();
  let bytes = 0;
  for (const source of sources) {
    if (!source || source.destroyed || counted.has(source.uid)) continue;
    counted.add(source.uid);

    const block = textureFormatBlock(source.format);
    const { mipLevelCount, arrayLayerCount } = source;
    let width = Math.floor(source.pixelWidth);
    let height = Math.floor(source.pixelHeight);
    if (!block || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
      || width <= 0 || height <= 0) return null;

    // Pixi 初始化 GPU 纹理时会写回 mipLevelCount。以物理像素逐级计算，并约束在合法的层数内。
    const maxMipLevels = Math.floor(Math.log2(Math.max(width, height))) + 1;
    const levels = Math.min(mipLevelCount || 1, maxMipLevels);
    for (let level = 0; level < levels; level += 1) {
      bytes += Math.ceil(width / block.width) * Math.ceil(height / block.height) * block.bytes * (arrayLayerCount || 1);
      width = Math.max(1, Math.floor(width / 2));
      height = Math.max(1, Math.floor(height / 2));
    }
  }
  return bytes;
}

type TextureFormatBlock = { width: number; height: number; bytes: number };
const RGBA8_BLOCK: TextureFormatBlock = { width: 1, height: 1, bytes: 4 };

function textureFormatBlock(format: TextureSource["format"]): TextureFormatBlock | null {
  switch (format) {
    case "rgba8unorm":
    case "bgra8unorm":
    case "rgb9e5ufloat":
    case "rgb10a2unorm":
    case "rg11b10ufloat":
    case "depth24plus":
    case "depth24plus-stencil8":
    case "depth32float":
      return RGBA8_BLOCK;
    case "stencil8":
      return { width: 1, height: 1, bytes: 1 };
    case "depth16unorm":
      return { width: 1, height: 1, bytes: 2 };
    case "depth32float-stencil8":
      return { width: 1, height: 1, bytes: 8 };
  }

  const channels = /^(rgba|bgra|rg|r)(8|16|32)(?:unorm|snorm|uint|sint|float)(?:-srgb)?$/.exec(format);
  if (channels?.[1]) return { width: 1, height: 1, bytes: channels[1].length * Number(channels[2]) / 8 };
  const astc = /^astc-(\d+)x(\d+)-unorm(?:-srgb)?$/.exec(format);
  if (astc) return { width: Number(astc[1]), height: Number(astc[2]), bytes: 16 };
  if (/^(?:bc[14]-|etc2-rgb8(?:a1)?unorm|eac-r11)/.test(format)) return { width: 4, height: 4, bytes: 8 };
  if (/^(?:bc[2357]-|bc6h-|etc2-rgba8unorm|eac-rg11)/.test(format)) return { width: 4, height: 4, bytes: 16 };
  return null;
}

function readChromePerformanceMemory(): ChromePerformanceMemory | undefined {
  return (performance as unknown as { memory?: ChromePerformanceMemory }).memory;
}

export function createMemorySnapshotCollector(
  app: Application,
  onSnapshot: (snap: MemorySnapshot) => void,
): MemorySnapshotCollector {
  let lastLogAtMs = 0;

  return {
    tick(nowMs, customMetrics): void {
      if (lastLogAtMs === 0) {
        lastLogAtMs = nowMs;
        return;
      }

      const elapsedMs = nowMs - lastLogAtMs;
      if (elapsedMs < MEMORY_LOG_INTERVAL_MS) {
        return;
      }

      const snap = collectSnapshot(app, customMetrics, elapsedMs);
      lastLogAtMs = nowMs;
      onSnapshot(snap);
    },
    stop(): void {
      lastLogAtMs = 0;
    },
  };
}

function collectSnapshot(
  app: Application,
  customMetrics: Record<string, number>,
  elapsedMs: number,
): MemorySnapshot {
  let jsHeapUsedMB: number | null = null;
  let jsHeapTotalMB: number | null = null;
  let jsHeapLimitMB: number | null = null;

  const mem = readChromePerformanceMemory();
  if (mem !== undefined) {
    jsHeapUsedMB = roundMB(mem.usedJSHeapSize);
    jsHeapTotalMB = roundMB(mem.totalJSHeapSize);
    jsHeapLimitMB = roundMB(mem.jsHeapSizeLimit);
  }

  let pixiTexturePoolKeys = 0;
  try {
    // PixiJS v8: renderer.texture 为纹理池对象，其 key 数量可作大致参考
    const texturePool = app.renderer.texture as unknown as Record<string, unknown>;
    pixiTexturePoolKeys = Object.keys(texturePool).length;
  } catch {
    // 忽略
  }

  return {
    timestamp: new Date().toISOString(),
    elapsedSec: roundSec(elapsedMs),
    jsHeapUsedMB,
    jsHeapTotalMB,
    jsHeapLimitMB,
    pixiTexturePoolKeys,
    custom: customMetrics,
  };
}

function roundMB(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

function roundSec(ms: number): number {
  return Math.round((ms / 1000) * 10) / 10;
}

