import type { RenderContract, RenderViewHandle } from "@/domain/renderer";
import type { SceneViewInput } from "@/domain/document/scene-view-input";
import type { SceneTimePolicy } from "@/domain/shared/scene-time";
import { createDemandFrameDriver } from "@/shared/timing/demand-frame-driver";

interface CanvasInputFrame {
  needsFrame(): boolean;
  advanceFrame(timeMs: number): void;
}

/** App 显式拥有此 View 的帧驱动；固定采样只在失效时请求补画。 */
export async function mountCanvasSceneView(options: {
  readonly renderer: RenderContract;
  readonly input: SceneViewInput;
  readonly time: SceneTimePolicy;
  readonly signal?: AbortSignal;
}) {
  const { renderer } = options;
  const abort = new AbortController();
  const onAbort = (): void => abort.abort(options.signal?.reason);
  if (options.signal?.aborted) onAbort();
  options.signal?.addEventListener("abort", onAbort, { once: true });
  let handle: RenderViewHandle;
  try { handle = await renderer.actions.mountView({ input: options.input, time: options.time, signal: abort.signal }); }
  catch (error) { options.signal?.removeEventListener("abort", onAbort); throw error; }
  let disposed = false;
  let inputFrame: CanvasInputFrame | null = null;
  let renderFailed = false;
  const frameListeners = new Set<() => void>();
  const needsRenderFrame = (): boolean => {
    if (renderFailed) return false;
    const status = renderer.queries.getViewStatus(handle);
    return status?.phase === "ready" && (status.dirty || status.needsContinuousFrame);
  };
  const driver = createDemandFrameDriver({
    request: (callback) => requestAnimationFrame(callback), cancel: (id) => cancelAnimationFrame(id),
    needsFrame: () => !disposed && (inputFrame?.needsFrame() === true || needsRenderFrame()),
    onFrame: (timeMs) => {
      const input = inputFrame;
      if (input?.needsFrame() === true) {
        try { input.advanceFrame(timeMs); }
        catch (error) {
          if (inputFrame === input) inputFrame = null;
          console.error("Canvas input frame failed", error);
        }
      }
      // 输入可能更新选区或视口，在本帧读取最新状态再绘制。
      if (disposed || !needsRenderFrame()) return;
      try {
        renderer.actions.updateViews([{ handle, sample: options.time.kind === "advancing"
          ? { clockId: options.time.clockId, timeMs } : undefined }]);
        for (const listener of [...frameListeners]) listener();
      } catch (error) {
        renderFailed = true;
        console.error("Canvas render frame failed", error);
      }
    },
  });
  const stopDemand = renderer.queries.subscribeFrameDemand(driver.wake);
  driver.wake();
  return {
    handle,
    get container() { return renderer.queries.getViewContainer(handle); },
    get canvas() { return renderer.queries.getViewCanvas(handle); },
    suspend(): () => void { return renderer.actions.suspendView(handle); },
    setInputFrame(input: CanvasInputFrame | null): void {
      if (disposed) return;
      inputFrame = input;
      if (input !== null) driver.wake();
    },
    wakeInput: driver.wake,
    subscribeFrames(listener: () => void): () => void { frameListeners.add(listener); return () => { frameListeners.delete(listener); }; },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      inputFrame = null;
      driver.dispose(); stopDemand(); frameListeners.clear();
      options.signal?.removeEventListener("abort", onAbort);
      abort.abort();
      renderer.actions.disposeView(handle);
    },
  };
}
