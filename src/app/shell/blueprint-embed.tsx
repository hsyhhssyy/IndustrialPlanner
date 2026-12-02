import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { AppHost } from "../host";
import { getEmbedSupplyKey, type BlueprintEmbedSupply, type EmbedBlueprintLoadProgress, type EmbedInteractiveSupplyTarget, type EmbedSupplySelection } from "../embed";
import { useViewportResizeAdapter } from "./canvas/viewport-resize-adapter";
import { resolveScreenProfileFromWindow } from "@/shared/browser/screen-profile";
import { BlueprintEmbedSupplyInspector, BlueprintEmbedSupplyMarkers } from "./blueprint-embed-supply";
import "./blueprint-embed.scss";

const TAP_MOVEMENT_LIMIT_PX = 6;
const TAP_DURATION_LIMIT_MS = 500;

export function BlueprintEmbed({ appHost, onReady, supply }: {
  appHost: AppHost;
  onReady: () => void;
  supply?: BlueprintEmbedSupply;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [selectedTarget, setSelectedTarget] = useState<EmbedInteractiveSupplyTarget | null>(null);
  const [selections, setSelections] = useState<readonly EmbedSupplySelection[]>(supply?.initialSelections ?? []);
  const [invalidOverride, setInvalidOverride] = useState(supply?.rejectedOverrides ?? false);
  const targets = useMemo(() => supply?.targets.filter(target => target.kind === "plant" || target.status === "ambiguous") ?? [], [supply]);
  const targetsByKey = useMemo(() => new Map(targets.map(target => [getEmbedSupplyKey(target), target])), [targets]);
  const plantTargets = useMemo(() => new Map(targets.filter(target => target.kind === "plant")
    .map(target => [target.entityId, target])), [targets]);
  const pointers = useRef(new Set<number>());
  const tap = useRef<{ pointerId: number; x: number; y: number; time: number; target: EmbedInteractiveSupplyTarget } | null>(null);
  const releasedTap = useRef<EmbedInteractiveSupplyTarget | null>(null);
  useViewportResizeAdapter({ view: appHost.mainCanvas.view, viewportSurfaceRef: surface });
  useLayoutEffect(() => {
    const element = surface.current;
    const container = appHost.mainCanvas.renderBinding?.container;
    if (!element || !container) return;
    element.appendChild(container);
    const adapter = appHost.gestureAdapter;
    const wheel = (event: WheelEvent) => { event.preventDefault(); adapter.handleWheel(event); };
    const blur = () => {
      tap.current = null;
      releasedTap.current = null;
      pointers.current.clear();
      adapter.handleBlur();
    };
    let releaseVisibility: (() => void) | null = null;
    const visibility = () => {
      if (document.visibilityState === "hidden") releaseVisibility ??= appHost.mainCanvas.suspend();
      else { releaseVisibility?.(); releaseVisibility = null; }
    };
    const resize = () => appHost.internalActions.setScreenProfile(resolveScreenProfileFromWindow());
    element.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("blur", blur);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", visibility);
    visibility();
    onReady();
    return () => {
      element.removeEventListener("wheel", wheel);
      window.removeEventListener("blur", blur);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", visibility);
      releaseVisibility?.();
      adapter.handleBlur();
      container.remove();
    };
  }, [appHost, onReady]);
  const adapter = appHost.gestureAdapter;
  const t = appHost.actions.translate;
  function traceMovement(event: PointerEvent<HTMLDivElement>) {
    const candidate = tap.current;
    if (candidate?.pointerId === event.pointerId
      && Math.hypot(candidate.x - event.clientX, candidate.y - event.clientY) > TAP_MOVEMENT_LIMIT_PX) {
      tap.current = null;
    }
  }
  function startPointer(event: PointerEvent<HTMLDivElement>) {
    pointers.current.add(event.pointerId);
    tap.current = null;
    releasedTap.current = null;
    if (selectedTarget === null && event.button === 0 && event.isPrimary && pointers.current.size === 1) {
      const key = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-supply-target]")?.dataset.supplyTarget : undefined;
      const hit = key === undefined && plantTargets.size > 0
        ? appHost.workspace.editor?.queries.findEntityAtClientPixelPoint(
            { x: event.clientX, y: event.clientY }, appHost.mainCanvas.view.state,
          ) : null;
      const target = key !== undefined ? targetsByKey.get(key) : hit ? plantTargets.get(hit.id) : undefined;
      if (target) tap.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, target };
    }
    event.currentTarget.focus();
    adapter.handlePointerDown(event);
  }
  function finishPointer(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    traceMovement(event);
    const candidate = tap.current;
    if (!cancelled && candidate?.pointerId === event.pointerId && pointers.current.size === 1
      && event.timeStamp - candidate.time <= TAP_DURATION_LIMIT_MS) {
      // 触屏会在 pointerup 后派发兼容鼠标事件。等画布收到 click 再挂载遮罩。
      releasedTap.current = candidate.target;
    }
    if (candidate?.pointerId === event.pointerId) tap.current = null;
    pointers.current.delete(event.pointerId);
  }
  return <>
  <div className="blueprint-embed" ref={surface} tabIndex={selectedTarget === null ? 0 : -1} aria-label="蓝图查看器"
    onPointerDown={startPointer}
    onPointerMove={event => { traceMovement(event); adapter.handlePointerMove(event); }}
    onPointerUp={event => { finishPointer(event, false); adapter.handlePointerUp(event); }}
    onPointerCancel={event => { finishPointer(event, true); adapter.handlePointerCancel(event); }}
    onLostPointerCapture={event => { finishPointer(event, true); adapter.handleLostPointerCapture(event); }}
    onClick={event => {
      if (event.detail === 0 || releasedTap.current === null) return;
      const target = releasedTap.current;
      releasedTap.current = null;
      setSelectedTarget(target);
    }}
    onKeyDown={event => { if (adapter.handleKeyDown(event)) event.preventDefault(); }}
    onKeyUp={event => { if (adapter.handleKeyUp(event)) event.preventDefault(); }}
    onBlur={() => adapter.handleBlur()}
    onContextMenu={event => event.preventDefault()}
    onDragOver={event => event.preventDefault()}
    onDrop={event => event.preventDefault()}
    onPaste={event => event.preventDefault()}
  >
    <BlueprintEmbedSupplyMarkers appHost={appHost} targets={targets} selections={selections}
      open={setSelectedTarget} suspended={selectedTarget !== null} />
  </div>
  {invalidOverride ? <p className="blueprint-embed-supply-notice" role="alert">{t("embed.supply.invalidLink")}</p> : null}
  {supply && selectedTarget ? <BlueprintEmbedSupplyInspector
    key={getEmbedSupplyKey(selectedTarget)}
    appHost={appHost}
    target={selectedTarget}
    supply={supply}
    selections={selections}
    onSelections={next => { setSelections(next); setInvalidOverride(false); }}
    close={() => { setSelectedTarget(null); surface.current?.focus(); }}
  /> : null}
  </>;
}

// AI-REMOVED 2026-11-27:
// Reason: 加载期间需要持续显示文字。
// Trigger: 用户要求减少嵌入蓝图的白屏。
// Evidence: blank 分支会在应用接管和预热期间清空 HTML 的初始提示。
// Replacement: 下方加载或错误两个状态。
// Risk: Low
// Human Review: Required
// Original code:
// export function BlueprintEmbedStatus({ error, blank = false }: { error?: string; blank?: boolean }) {
//   return <div className="blueprint-embed-status" role={error ? "alert" : "status"}>
//     {error ?? (blank ? null : "正在加载蓝图…")}
//   </div>;
// }
export type BlueprintEmbedProgress = EmbedBlueprintLoadProgress | { stage: "warmup"; seconds: number }
  | { stage: "scene" } | { stage: "canvas" };

export function BlueprintEmbedStatus({ error, progress }: { error?: string; progress?: BlueprintEmbedProgress }) {
  let stageText: string | undefined;
  switch (progress?.stage) {
    case "manifest":
      stageText = "正在读取蓝图清单…";
      break;
    case "files":
      stageText = `正在读取蓝图文件（${progress.completed}/${progress.total}）`;
      break;
    case "registry":
      stageText = "正在加载设备数据…";
      break;
    case "layout":
      stageText = "正在解析蓝图…";
      break;
    case "warmup":
      stageText = `正在预热（${progress.seconds} 秒仿真时间）`;
      break;
    case "scene":
      stageText = "正在准备仿真场景…";
      break;
    case "canvas":
      stageText = "正在准备画布…";
      break;
  }
  return <div className="blueprint-embed-status" role={error === undefined ? "status" : "alert"} lang={error === undefined ? "zh-CN" : undefined}>
    {error ?? "正在加载蓝图…"}
    {error === undefined && <>
      {stageText && <span>{stageText}</span>}
      <progress aria-label="蓝图加载进度"
        value={progress?.stage === "files" ? progress.completed : undefined}
        max={progress?.stage === "files" ? progress.total : undefined} />
    </>}
  </div>;
}
