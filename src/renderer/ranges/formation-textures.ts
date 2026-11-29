import { Rectangle, Texture } from "pixi.js";

import { createPublicAssetUrl } from "@/shared/browser/public-asset-url";

import { loadDeviceAnimationTexture, TextureAssetLeases, type RenderResourceScope } from "../texture";

interface FormationPage {
  readonly url: string;
  used: boolean;
  texture: Texture | null;
  readonly frames: Map<number, Texture>;
}

export const FORMATION_RETRY_COOLDOWN_MS = 30_000;

/** 同一可见资源的失败批次最多尝试三次。 */
export async function loadFormationResource<T>(load: () => Promise<T>, active: () => boolean): Promise<T | undefined> {
  for (let attempt = 0; active(); attempt++) {
    try { return await load(); }
    catch (error) {
      if (!active()) return undefined;
      if (attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 200));
    }
  }
  return undefined;
}

/** 每个 surface 只持有当前可见帧引用的页；底层位图按 URL 跨 surface 计数。 */
export class FormationTextures {
  private readonly retryAfter = new Map<string, number>();

  resetFailures(): void { this.retryAfter.clear(); }

  private readonly leases = new TextureAssetLeases();
  private readonly pages = new Map<string, FormationPage>();

  constructor(private readonly resources: RenderResourceScope) {}

  begin(): void {
    for (const page of this.pages.values()) page.used = false;
  }

  get(path: string, initialize: (texture: Texture) => void, frame?: { index: number; x: number; y: number; width: number; height: number }): Texture | null {
    let page = this.pages.get(path);
    if (!page) {
      const cooldown = this.retryAfter.get(path);
      if (cooldown !== undefined && performance.now() < cooldown) return null;
      const url = createPublicAssetUrl(path);
      const pending: FormationPage = { url, used: true, texture: null, frames: new Map() };
      page = pending;
      this.pages.set(path, pending);
      const optional = path.startsWith("3d-top-view/animations/");
      const active = () => this.pages.get(path) === pending;
      const loading = loadFormationResource(
        () => this.leases.acquire(url, () => loadDeviceAnimationTexture(url, 1)), active,
      ).then(texture => {
        if (!texture || !active()) return;
        initialize(texture);
        pending.texture = texture;
        this.retryAfter.delete(path);
        if (optional) this.resources.requestRedraw();
      }).catch((error: unknown) => {
        if (!active()) return;
        if (!optional && !this.retryAfter.has(path)) console.warn("Formation texture unavailable", { path, error });
        this.retryAfter.set(path, performance.now() + FORMATION_RETRY_COOLDOWN_MS);
        this.pages.delete(path);
        void this.leases.release(url).catch((reason: unknown) => console.warn("Formation texture release failed", reason));
      });
      // 可选离线包不在本机时，保留已发布的静态整身，首屏无需等待失败的流光。
      if (!optional) this.resources.track(loading);
    }
    page.used = true;
    if (!page.texture || !frame) return page.texture;
    let texture = page.frames.get(frame.index);
    if (!texture) {
      texture = new Texture({ source: page.texture.source, frame: new Rectangle(frame.x, frame.y, frame.width, frame.height) });
      page.frames.set(frame.index, texture);
    }
    return texture;
  }

  end(): void {
    for (const [path, page] of this.pages) {
      if (page.used) continue;
      this.pages.delete(path);
      for (const frame of page.frames.values()) frame.destroy(false);
      void this.leases.release(page.url).catch((error: unknown) => console.warn("Formation texture release failed", error));
    }
  }

  destroy(): void {
    this.begin();
    this.end();
    this.leases.destroy();
    this.retryAfter.clear();
  }
}
