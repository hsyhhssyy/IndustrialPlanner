import { Container } from "pixi.js";

import type { RenderLayerId, RenderLayerMap } from "./render-sprite";

/** 每个 Sprite 独占自己的根，场景只决定具名位置的挂载目标。 */
export abstract class LayeredRenderSprite {
  private currentLayerMap: RenderLayerMap | null = null;
  private readonly layerRoots = new Map<RenderLayerId, Container>();
  private destroyed = false;
  private visible = true;

  protected constructor(private readonly label: string) {}

  public attach(layers: RenderLayerMap): void {
    this.ensureNotDestroyed();

    if (this.currentLayerMap === layers) {
      return;
    }

    this.detach();
    this.currentLayerMap = layers;

    for (const [layerId, root] of this.layerRoots) {
      this.attachRoot(layers, layerId, root);
    }
  }

  public destroy(): void {
    if (this.destroyed) {
      return;
    }

    this.destroyed = true;
    this.onDestroy();
    this.detach();

    for (const root of this.layerRoots.values()) {
      root.destroy({ children: true });
    }

    this.layerRoots.clear();
  }

  public setVisible(visible: boolean): void {
    this.ensureNotDestroyed();
    this.visible = visible;

    for (const root of this.layerRoots.values()) {
      root.visible = visible;
    }
  }

  protected getRootOfLayer(layerId: RenderLayerId): Container {
    this.ensureNotDestroyed();

    const existingRoot = this.layerRoots.get(layerId);
    if (existingRoot !== undefined) {
      return existingRoot;
    }

    const root = new Container({ label: `${this.label}.${layerId}`, visible: this.visible });
    this.layerRoots.set(layerId, root);

    if (this.currentLayerMap !== null) {
      this.attachRoot(this.currentLayerMap, layerId, root);
    }

    return root;
  }

  /** 返回所有已创建的层容器，供子类批量调整 alpha/visible 等属性 */
  protected getAllRoots(): IterableIterator<Container> {
    return this.layerRoots.values();
  }

  protected onDestroy(): void {}

  protected isDestroyed(): boolean {
    return this.destroyed;
  }

  protected ensureNotDestroyed(): void {
    if (this.destroyed) {
      throw new Error("Cannot use a destroyed render sprite.");
    }
  }

  private attachRoot(layers: RenderLayerMap, layerId: RenderLayerId, root: Container): void {
    const target = layers[layerId];
    const parent = typeof target === "function" ? target() : target;
    if (!parent) throw new Error(`Render layer "${layerId}" is unavailable in this scene.`);
    parent.addChild(root);
  }

  private detach(): void {
    for (const root of this.layerRoots.values()) {
      if (root.parent !== null) {
        root.parent.removeChild(root);
      }
    }
    this.currentLayerMap = null;
  }
}
