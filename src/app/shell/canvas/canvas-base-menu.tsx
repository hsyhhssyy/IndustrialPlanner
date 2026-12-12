import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { observer } from "mobx-react-lite";
import type { AppHost } from "@/app/host/app-host";
import { baseDisplayName, splitBaseGroup } from "@/app/industrial-workbench";
import type { BaseDefinition } from "@/domain/registry/types/base-definition";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";
import { cm } from "@/app/shell/shared/css-module-class";
import { OverlayStackLayer } from "@/app/shell/shared/overlay-stack";
import { WorkbenchIcon } from "@/app/shell/shared/workbench-icons";
import { useEditorDocumentSnapshot, type BaseSwitch } from "../hooks";
import styles from "@/app/shell/app-shell.module.scss";

export const CanvasBaseMenu = observer(function CanvasBaseMenu({
  appHost,
  baseSwitch,
}: {
  appHost: AppHost;
  baseSwitch: BaseSwitch;
}) {
  const bases = appHost.workspace.registry.baseDefinitions;
  const baseId = useEditorDocumentSnapshot(appHost.workspace.editor, selectDocumentBaseId);
  const currentBase = bases.find((base) => base.id === baseId);
  const canOpen = currentBase !== undefined && baseSwitch.canSelect(currentBase);
  const t = appHost.actions.translate;
  const menuId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<{ baseId: string; rect: DOMRect } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = canOpen && anchor !== null && anchor.baseId === baseId;

  useEffect(() => {
    if (!open) return;
    const currentItem = menuRef.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
    currentItem?.focus();
    const closeOnResize = () => setAnchor(null);
    window.addEventListener("resize", closeOnResize);
    return () => window.removeEventListener("resize", closeOnResize);
  }, [open]);

  if (currentBase === undefined) return null;

  const name = baseDisplayName(currentBase, t);
  const { formalBases, draftBases } = open
    ? splitBaseGroup(bases.filter((base) => base.tag === currentBase.tag))
    : { formalBases: [], draftBases: [] };

  function closeMenu(): void {
    setAnchor(null);
    triggerRef.current?.focus({ preventScroll: true });
  }

  function openMenu(): void {
    const trigger = triggerRef.current;
    if (!canOpen || baseSwitch.isSubmitting || trigger === null || baseId === null) return;
    // 菜单会接管后续松键事件，先结束画布正在处理的按键和手势。
    appHost.gestureAdapter.handleBlur();
    setError(null);
    setAnchor({ baseId, rect: trigger.getBoundingClientRect() });
  }

  async function selectBase(base: BaseDefinition): Promise<void> {
    if (baseSwitch.isSubmitting) return;

    setError(null);
    try {
      await baseSwitch.switchTo(base);
      closeMenu();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : appHost.state.settings.locale === "zh-CN"
        ? "切换基地失败，请重试。"
        : "Could not switch bases. Try again.");
    }
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    event.stopPropagation();
    if (baseSwitch.isSubmitting) return;

    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      closeMenu();
      return;
    }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;

    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
    const focusedIndex = items.findIndex((item) => item === document.activeElement);
    let nextIndex = 0;
    if (event.key === "End") nextIndex = items.length - 1;
    if (event.key === "ArrowUp") nextIndex = (focusedIndex + items.length - 1) % items.length;
    if (event.key === "ArrowDown") nextIndex = (focusedIndex + 1) % items.length;
    items[nextIndex]?.focus();
  }

  function renderBase(base: BaseDefinition) {
    const checked = base.id === baseId;
    return (
      <button
        aria-checked={checked}
        aria-disabled={baseSwitch.isSubmitting || undefined}
        className={cm(styles, "canvas-base-menu-item")}
        data-base-id={base.id}
        key={base.id}
        onClick={() => { void selectBase(base); }}
        role="menuitemradio"
        tabIndex={-1}
        type="button"
      >
        <span>{baseDisplayName(base, t)}</span>
        {checked && <WorkbenchIcon className={cm(styles, "canvas-base-menu-icon")} kind="confirm" />}
      </button>
    );
  }

  return (
    <>
      <button
        aria-controls={open ? menuId : undefined}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cm(styles, "canvas-bottom-left-secondary-toolbar-button canvas-base-menu-trigger")}
        data-ui-button-id="canvas-base-switch"
        aria-disabled={baseSwitch.isSubmitting || undefined}
        disabled={!canOpen}
        onClick={() => { if (open) closeMenu(); else openMenu(); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.stopPropagation();
            event.preventDefault();
            openMenu();
          } else if (event.key === "Enter" || event.key === " ") {
            event.stopPropagation();
          }
        }}
        onKeyUp={(event) => {
          if (["Escape", "Enter", " ", "ArrowUp", "ArrowDown"].includes(event.key)) event.stopPropagation();
        }}
        ref={triggerRef}
        title={name}
        type="button"
      >
        <span>{name}</span>
        <WorkbenchIcon className={cm(styles, "canvas-base-menu-arrow")} kind="chevron-right" />
      </button>
      <OverlayStackLayer kind="system" layerId="canvas-base-menu" visible={open}>
        {({ zIndex }) => anchor === null ? null : (
          <div className={cm(styles, "canvas-base-menu-layer")} style={{ zIndex }}>
            <div
              aria-hidden="true"
              className={cm(styles, "canvas-base-menu-backdrop")}
              onClick={() => { if (!baseSwitch.isSubmitting) closeMenu(); }}
            />
            <div
              className={cm(styles, "canvas-base-menu-popover")}
              onWheel={(event) => event.stopPropagation()}
              style={{
                left: `min(${anchor.rect.left}px, calc(100vw - var(--canvas-base-menu-width) - 12px))`,
                bottom: window.innerHeight - anchor.rect.top + 6,
                maxHeight: Math.max(0, Math.min(300, anchor.rect.top - 12)),
              }}
            >
              {error && <div className={cm(styles, "canvas-base-menu-error")} role="alert">{error}</div>}
              <div
                aria-label={t("workbench.leftRail.base")}
                className={cm(styles, "canvas-base-menu-list")}
                id={menuId}
                onKeyDown={handleMenuKeyDown}
                onKeyUp={(event) => event.stopPropagation()}
                ref={menuRef}
                role="menu"
              >
                {formalBases.map(renderBase)}
                {formalBases.length > 0 && draftBases.length > 0 && <hr />}
                {draftBases.map(renderBase)}
              </div>
            </div>
          </div>
        )}
      </OverlayStackLayer>
    </>
  );
});
