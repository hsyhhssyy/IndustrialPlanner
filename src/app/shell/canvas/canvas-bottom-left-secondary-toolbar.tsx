import type { AppHost } from "@/app/host/app-host";
import type { CanvasInteractionController } from "@/app/canvas";
import type { UiButtonHoldState } from "@/app/input/gesture/adapter";
import { preventTouchPointerCompatibilityMouseEvents } from "@/app/shell/shared/ui-shell-null-handlers";
import { WorkbenchIcon } from "@/app/shell/shared/workbench-icons";
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from "react";
import { useEffect, useState } from "react";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";

const ROTATE_VIEW_BUTTON_ID = "canvas-bottom-left-secondary-toolbar-button-rotate-view";

interface CanvasBottomLeftSecondaryToolbarProps {
  appHost: AppHost;
  offsetForFloatingTools: boolean;
  canvas?: CanvasInteractionController;
  children?: ReactNode;
}

function joinClassNames(values: Array<string | undefined | false>): string {
  return values.filter(Boolean).join(" ");
}

export function CanvasBottomLeftSecondaryToolbar({
  appHost,
  offsetForFloatingTools,
  canvas = appHost.mainCanvas,
  children,
}: CanvasBottomLeftSecondaryToolbarProps) {
  const t = appHost.actions.translate;
  const label = t("action.rotateView");
  const gestureAdapter = canvas.gestureAdapter;
  const [holdState, setHoldState] = useState<UiButtonHoldState>(() =>
    gestureAdapter.getUiButtonHoldState(),
  );

  useEffect(() => gestureAdapter.subscribeUiButtonHoldState(setHoldState), [gestureAdapter]);

  const stopUiPropagation = (
    event:
      | ReactMouseEvent<HTMLElement>
      | ReactPointerEvent<HTMLElement>
      | ReactWheelEvent<HTMLElement>,
  ) => {
    event.stopPropagation();
  };

  const stopUiPropagationAndDefault = (
    event: ReactMouseEvent<HTMLElement> | ReactWheelEvent<HTMLElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const stopTouchPointerDownPropagation = (event: ReactPointerEvent<HTMLElement>) => {
    preventTouchPointerCompatibilityMouseEvents(event);
    event.stopPropagation();
  };

  const handleRotateButtonPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    stopTouchPointerDownPropagation(event);
    if (
      (event.pointerType !== "mouse" && event.pointerType !== "touch" && event.pointerType !== "pen")
      || (event.pointerType === "mouse" && event.button !== 0)
    ) {
      return;
    }

    if (typeof event.currentTarget.setPointerCapture === "function") {
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    gestureAdapter.handleUiButtonPressStart({
      uiButtonId: ROTATE_VIEW_BUTTON_ID,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      button: event.button,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      sourceEvent: event.nativeEvent,
    });
  };

  const handleRotateButtonPressEnd = (
    event: ReactPointerEvent<HTMLButtonElement>,
    reason: "release" | "cancel",
  ) => {
    event.stopPropagation();
    if (
      event.pointerType !== "mouse"
      && event.pointerType !== "touch"
      && event.pointerType !== "pen"
    ) {
      return;
    }

    gestureAdapter.handleUiButtonPressEnd({
      uiButtonId: ROTATE_VIEW_BUTTON_ID,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      button: event.button,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      sourceEvent: event.nativeEvent,
    }, reason);
    if (
      typeof event.currentTarget.hasPointerCapture === "function"
      && event.currentTarget.hasPointerCapture(event.pointerId)
    ) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const showHoldProgress = holdState.visible && holdState.uiButtonId === ROTATE_VIEW_BUTTON_ID;

  return (
    <div
      aria-label={t("toolbar.canvasBottomLeftSecondary")}
      className={cm(styles, joinClassNames([
        "canvas-bottom-left-secondary-toolbar",
        offsetForFloatingTools ? "is-offset-for-floating-tools" : undefined,
      ]))}
      onAuxClick={stopUiPropagationAndDefault}
      onClick={stopUiPropagation}
      onContextMenu={stopUiPropagationAndDefault}
      onPointerCancel={stopUiPropagation}
      onPointerDown={stopUiPropagation}
      onPointerMove={stopUiPropagation}
      onPointerUp={stopUiPropagation}
      onWheel={stopUiPropagationAndDefault}
    >
      <button
        aria-label={label}
        className={cm(styles, "canvas-bottom-left-secondary-toolbar-button")}
        data-ui-button-id={ROTATE_VIEW_BUTTON_ID}
        onClick={event => {
          stopUiPropagation(event);
          if (event.detail === 0) canvas.view.actions.setViewportDisplayRotation(((canvas.view.state.displayRotation + 90) % 360) as 0 | 90 | 180 | 270);
        }}
        onContextMenu={stopUiPropagationAndDefault}
        onLostPointerCapture={(event) => handleRotateButtonPressEnd(event, "cancel")}
        onMouseDown={event => {
          // pointerdown 已启动旋转。保留画布焦点，避免兼容 mousedown 引起的 blur 取消本次按压。
          if (event.button === 0) stopUiPropagationAndDefault(event);
        }}
        onPointerCancel={(event) => handleRotateButtonPressEnd(event, "cancel")}
        onPointerDown={handleRotateButtonPointerDown}
        onPointerMove={stopUiPropagation}
        onPointerUp={(event) => handleRotateButtonPressEnd(event, "release")}
        title={label}
        type="button"
      >
        <WorkbenchIcon className={cm(styles, "canvas-bottom-left-secondary-toolbar-icon")} kind="rotate" />
        {showHoldProgress ? (
          <span
            aria-hidden="true"
            className={cm(styles, "canvas-bottom-left-secondary-toolbar-hold-progress")}
            key={holdState.gestureId ?? holdState.startedAt ?? "hold"}
          >
            <span
              className={cm(styles, "canvas-bottom-left-secondary-toolbar-hold-progress-fill")}
              style={{ animationDuration: `${holdState.durationMs}ms` }}
            />
          </span>
        ) : null}
        <span className={cm(styles, "sr-only")}>{label}</span>
      </button>
      {children}
    </div>
  );
}
