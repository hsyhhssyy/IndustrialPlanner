import { useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { AppHost } from "../host";
import { getEmbedSupplyKey, type BlueprintEmbedLayoutDrag, type BlueprintEmbedSupply, type EmbedBlueprintLoadProgress, type EmbedInteractiveSupplyTarget, type EmbedSupplySelection } from "../embed";
import { useViewportResizeAdapter } from "./canvas/viewport-resize-adapter";
import type { GridFloatPoint, GridRotation } from "@/domain/shared/grid";
import { resolveScreenProfileFromWindow } from "@/shared/browser/screen-profile";
import { resolveWorldVectorFromViewportVector } from "@/shared/geometry/viewport-transform";
import { BlueprintEmbedSupplyInspector, BlueprintEmbedSupplyMarkers } from "./blueprint-embed-supply";
import "./blueprint-embed.scss";

const TAP_MOVEMENT_LIMIT_PX = 6;
const TAP_DURATION_LIMIT_MS = 500;

interface LayoutPress {
  readonly entityId: string;
  readonly pointerId: number;
  readonly pointerType: "mouse" | "touch";
  readonly gridCellPixelSize: number;
  readonly rotation: GridRotation;
}

export function BlueprintEmbed({ appHost, onReady, supply, layoutDrag }: {
  appHost: AppHost;
  onReady: () => void;
  supply?: BlueprintEmbedSupply;
  layoutDrag?: BlueprintEmbedLayoutDrag;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const [selectedTarget, setSelectedTarget] = useState<EmbedInteractiveSupplyTarget | null>(null);
  const [editedSupply, setEditedSupply] = useState<{
    supply: BlueprintEmbedSupply;
    selections: readonly EmbedSupplySelection[];
  } | null>(null);
  const selections = editedSupply !== null && editedSupply.supply === supply
    ? editedSupply.selections
    : supply?.initialSelections ?? [];
  const [invalidOverride, setInvalidOverride] = useState(supply?.rejectedOverrides ?? false);
  const targets = useMemo(() => supply?.targets.filter(target => target.kind === "plant" || target.status === "ambiguous") ?? [], [supply]);
  const targetsByKey = useMemo(() => new Map(targets.map(target => [getEmbedSupplyKey(target), target])), [targets]);
  const plantTargets = useMemo(() => new Map(targets.filter(target => target.kind === "plant")
    .map(target => [target.entityId, target])), [targets]);
  const pointers = useRef(new Set<number>());
  const tap = useRef<{ pointerId: number; x: number; y: number; time: number; target: EmbedInteractiveSupplyTarget } | null>(null);
  const releasedTap = useRef<EmbedInteractiveSupplyTarget | null>(null);
  const layoutPress = useRef<LayoutPress | null>(null);
  const adapter = appHost.gestureAdapter;
  const blur = useCallback(() => {
    tap.current = null;
    releasedTap.current = null;
    layoutPress.current = null;
    pointers.current.clear();
    adapter.handleBlur();
  }, [adapter]);
  useViewportResizeAdapter({ view: appHost.mainCanvas.view, viewportSurfaceRef: surface });
  useLayoutEffect(() => {
    if (!layoutDrag) return;
    let drag: { gestureId: string; deltaAt(position: GridFloatPoint): GridFloatPoint } | null = null;
    return appHost.gestureActionRouter.registerModule({
      id: "blueprint-embed-layout-drag",
      priority: 1,
      cancel() {
        layoutPress.current = null;
        if (drag === null) return;
        drag = null;
        layoutDrag.cancel();
      },
      handle(event) {
        if (event.type === "mouse dragstart" || event.type === "touch dragstart") {
          const press = layoutPress.current;
          if (!press || drag !== null) return { status: "ignored" };
          const matches = event.type === "mouse dragstart"
            ? press.pointerType === "mouse" && event.originButton === 0
            : press.pointerType === "touch" && press.pointerId === event.primaryId;
          if (!matches || !layoutDrag.start(press.entityId)) return { status: "ignored" };
          tap.current = null;
          const start = event.startPosition;
          drag = {
            gestureId: event.gestureId,
            deltaAt(position) {
              // 拖动的整格位移只跟随指针，取景或缩放变化不会改变本次起手的换算基准。
              const vector = resolveWorldVectorFromViewportVector({
                viewportVector: { x: position.x - start.x, y: position.y - start.y },
                displayRotation: press.rotation,
              });
              return {
                x: Math.round(vector.x / press.gridCellPixelSize),
                y: Math.round(vector.y / press.gridCellPixelSize),
              };
            },
          };
          layoutDrag.preview(drag.deltaAt(event.position));
          return { status: "claimed" };
        }
        if (drag === null || drag.gestureId !== event.gestureId) return { status: "ignored" };
        if (event.type === "mouse dragmove" || event.type === "touch dragmove") {
          layoutDrag.preview(drag.deltaAt(event.position));
          return { status: "handled" };
        }
        if (event.type === "mouse dragend" || event.type === "touch dragend") {
          const current = drag;
          drag = null;
          if (event.reason === "release") layoutDrag.finish(current.deltaAt(event.position));
          else layoutDrag.cancel();
          return { status: "handled" };
        }
        return { status: "ignored" };
      },
    });
  }, [appHost, layoutDrag]);
  useLayoutEffect(() => {
    const element = surface.current;
    const container = appHost.mainCanvas.renderBinding?.container;
    if (!element || !container) return;
    element.appendChild(container);
    const wheel = (event: WheelEvent) => { event.preventDefault(); adapter.handleWheel(event); };
    let releaseVisibility: (() => void) | null = null;
    const visibility = () => {
      if (document.visibilityState === "hidden") {
        if (releaseVisibility === null) {
          blur();
          releaseVisibility = appHost.mainCanvas.suspend();
        }
      }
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
  }, [adapter, appHost, blur, onReady]);
  const t = appHost.actions.translate;
  function traceMovement(event: PointerEvent<HTMLDivElement>) {
    const candidate = tap.current;
    if (candidate?.pointerId === event.pointerId
      && Math.hypot(candidate.x - event.clientX, candidate.y - event.clientY) > TAP_MOVEMENT_LIMIT_PX) {
      tap.current = null;
    }
  }
  function startPointer(event: PointerEvent<HTMLDivElement>) {
    event.currentTarget.focus();
    pointers.current.add(event.pointerId);
    tap.current = null;
    releasedTap.current = null;
    layoutPress.current = null;
    if (selectedTarget === null && event.button === 0 && event.isPrimary && pointers.current.size === 1) {
      const key = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-supply-target]")?.dataset.supplyTarget : undefined;
      const pointerType = event.pointerType;
      const canDrag = layoutDrag !== undefined && (pointerType === "mouse" || pointerType === "touch");
      const view = appHost.mainCanvas.view;
      const hit = key === undefined && (plantTargets.size > 0 || canDrag)
        ? appHost.workspace.editor?.queries.findEntityAtClientPixelPoint(
            { x: event.clientX, y: event.clientY }, view.state,
          ) : null;
      const target = key !== undefined ? targetsByKey.get(key) : hit ? plantTargets.get(hit.id) : undefined;
      if (target) tap.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, target };
      const entityId = target?.entityId ?? hit?.id;
      if (canDrag && entityId !== undefined && view.state.gridCellPixelSize > 0) {
        layoutPress.current = {
          entityId, pointerId: event.pointerId, pointerType,
          gridCellPixelSize: view.state.gridCellPixelSize, rotation: view.state.displayRotation,
        };
      }
    }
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
    if (layoutPress.current?.pointerId === event.pointerId) layoutPress.current = null;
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
    onBlur={event => {
      // 触屏轻点供料按钮时，焦点可能在兼容 click 前从画布转到该按钮。
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) blur();
    }}
    onContextMenu={event => event.preventDefault()}
    onDragOver={event => event.preventDefault()}
    onDrop={event => event.preventDefault()}
    onPaste={event => event.preventDefault()}
  >
    <BlueprintEmbedSupplyMarkers appHost={appHost} targets={targets} selections={selections} layoutDrag={layoutDrag}
      open={setSelectedTarget} suspended={selectedTarget !== null} />
  </div>
  {invalidOverride ? <p className="blueprint-embed-supply-notice" role="alert">{t("embed.supply.invalidLink")}</p> : null}
  {supply && selectedTarget ? <BlueprintEmbedSupplyInspector
    key={getEmbedSupplyKey(selectedTarget)}
    appHost={appHost}
    target={selectedTarget}
    supply={supply}
    selections={selections}
    onSelections={next => { setEditedSupply({ supply, selections: next }); setInvalidOverride(false); }}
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
