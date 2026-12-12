import { isEntityAvailableForBase } from "@/shared/simulation-engine";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { observer } from "mobx-react-lite";
import { runInAction } from "mobx";

import { canPlaceEntityDefinitionInBase } from "@/app/placement-zone-availability";
import { createPublicAssetUrl } from "@/shared/browser/public-asset-url";
import { resolveEntityVariantName, resolveEntityCraftGroupKey } from "@/shared/entity-variants";
import {
  QUICK_PLACE_FAVORITE_LIMIT,
  QUICK_PLACE_SLOT_SHORTCUTS,
  buildQuickPlaceDeviceEntries,
  filterQuickPlaceDeviceEntries,
  moveQuickPlaceFavoriteToSlot,
  normalizeQuickPlaceFavorites,
  placeQuickPlaceFavoriteAtSlot,
  removeQuickPlaceFavoriteAtSlot,
  triggerQuickPlaceDeviceSelection,
} from "@/app/quick-place";
// AI-REMOVED 2026-08-30:
// Reason: 快速放置固定按键由 quick-place Shortcut Routes 解析。
// Trigger: ST2-RQ-020 输入层统一。
// Evidence: quick-place.favorite-* Route 直接携带 slotIndex。
// Replacement: quick-place-gesture-module.ts shortcutRoutes
// Risk: Low
// Human Review: Required
//
// Original code:
// import { resolveQuickPlaceSlotIndexFromKey } from "@/app/quick-place";
import type { AppHost } from "@/app/host/app-host";
import { useEditorDocumentSnapshot } from "../hooks";
import { cm } from "@/app/shell/shared/css-module-class";
import { preventTouchPointerCompatibilityMouseEvents } from "@/app/shell/shared/ui-shell-null-handlers";
import styles from "@/app/shell/app-shell.module.scss";

const QUICK_PLACE_DRAG_FORMAT = "application/x-industrial-planner-quick-place";

type QuickPlaceDragPayload =
  | {
    readonly source: "menu";
    readonly deviceId: string;
  }
  | {
    readonly source: "favorite";
    readonly deviceId: string;
    readonly index: number;
  };

export const QuickPlacePopup = observer(function QuickPlacePopup({ appHost }: { appHost: AppHost }) {
  const editor = appHost.workspace.editor;
  const documentBaseId = useEditorDocumentSnapshot(editor, selectDocumentBaseId, Object.is);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const favoritesRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const deviceButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const activeDragPayloadRef = useRef<QuickPlaceDragPayload | null>(null);
  const favoriteDropHandledRef = useRef(false);
  const dropTargetIndexRef = useRef<number | null>(null);
  const suppressPointerSelectionRef = useRef(false);
  const [draggingFavoriteIndex, setDraggingFavoriteIndex] = useState<number | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  // AI-REMOVED 2026-08-30:
  // Reason: 当前高亮结果必须由 UI 与 Shortcut Route 共享，不能继续保存在组件局部 state。
  // Trigger: ST2-RQ-020 快速放置键盘 Route 迁移。
  // Evidence: ArrowUp/ArrowDown/Enter handler 已位于 quick-place-gesture-module.ts。
  // Replacement: appHost.internalState.runtime.quickPlace.activeResultId
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const [activeResultId, setActiveResultId] = useState<string | null>(null);
  const deviceListId = useId();
  const t = appHost.actions.translate;
  const runtime = appHost.mainCanvas.state.runtime.quickPlace;
  const activeResultId = runtime.activeResultId;
  const anchor = runtime.anchor;
  const visible = runtime.visible && anchor !== null;
  const currentBaseId = documentBaseId ?? null;
  const entries = useMemo(() =>
    buildQuickPlaceDeviceEntries({
      definitions: appHost.workspace.registry.entityDefinitions,
      translate: t,
      canUseDefinition: (definition) => canPlaceEntityDefinitionInBase(appHost, definition, currentBaseId),
    }),
  [appHost, currentBaseId, t]);
  const availableEntityIds = useMemo(
    () => new Set(entries.map((entry) => entry.id)),
    [entries],
  );
  const registeredEntityIds = useMemo(
    () => new Set(appHost.workspace.registry.entityDefinitions.map((definition) => definition.id)),
    [appHost],
  );
  const favorites = normalizeQuickPlaceFavorites(
    appHost.internalState.workbench.quickPlaceFavoriteEntityIds,
    registeredEntityIds,
  );
  const entryById = useMemo(
    () => new Map(entries.map((entry) => [entry.id, entry])),
    [entries],
  );
  const variantById = useMemo(() => {
    const countsByGroup = new Map<string, number>();
    for (const entry of entries) {
      const group = resolveEntityCraftGroupKey(entry.definition);
      if (group !== null) countsByGroup.set(group, (countsByGroup.get(group) ?? 0) + 1);
    }
    return new Map(entries.map((entry) => {
      const variantName = resolveEntityVariantName(entry.definition);
      const group = resolveEntityCraftGroupKey(entry.definition);
      return [
        entry.id,
        variantName === null || group === null || (countsByGroup.get(group) ?? 0) <= 1
          ? undefined
          : appHost.workspace.registry.entityVariantDefinitions[variantName],
      ] as const;
    }));
  }, [appHost, entries]);
  const filteredEntries = useMemo(
    () => filterQuickPlaceDeviceEntries(entries, runtime.searchQuery),
    [entries, runtime.searchQuery],
  );

  useEffect(() => {
    if (!visible) {
      return;
    }

    if (!arraysEqual(favorites, appHost.internalState.workbench.quickPlaceFavoriteEntityIds)) {
      runInAction(() => {
        appHost.internalState.workbench.quickPlaceFavoriteEntityIds = favorites;
      });
    }
  }, [appHost, favorites, visible]);

  // AI-REMOVED 2026-07-18:
  // Reason: 快速放置浮窗不应替用户决定输入焦点，避免打开浮窗时自动唤起输入法。
  // Trigger: 用户要求 PC 与移动端统一取消自动聚焦，搜索必须由用户主动点击输入框开始。
  // Evidence: 此 effect 是浮窗显示后唯一主动调用 searchInputRef.focus() 的位置。
  // Replacement: 搜索框保留原生点击聚焦；下方 document pointerdown 监听统一处理外部交互失焦。
  // Risk: 键盘用户打开浮窗后需要先手动聚焦搜索框才能输入；符合本次统一交互要求。
  // Human Review: Required
  //
  // Original code:
  // useEffect(() => {
  //   if (!visible) {
  //     return;
  //   }
  //
  //   searchInputRef.current?.focus({ preventScroll: true });
  // }, [visible]);

  // AI-CORRECTION 2026-08-29: 上述取消统一自动聚焦的规则仍适用于指针入口；
  // 快速放置键盘快捷键现在显式请求搜索焦点，以支持连续键盘搜索与选择。
  useEffect(() => {
    if (!visible) {
      return;
    }

    // AI-REMOVED 2026-08-30:
    // Reason: activeResultId 已迁入共享 QuickPlaceRuntime。
    // Trigger: ST2-RQ-020 Route 与 UI 共享高亮结果。
    // Evidence: runtime.activeResultId 同时由本 effect 与 quick-place Route 更新。
    // Replacement: runInAction assignment below
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // setActiveResultId(null);
    runInAction(() => {
      runtime.activeResultId = null;
    });
    if (runtime.openSource === "keyboard-shortcut") {
      searchInputRef.current?.focus({ preventScroll: true });
    }
  }, [runtime, runtime.openSource, visible]);

  useEffect(() => {
    if (activeResultId === null) {
      return;
    }

    deviceButtonRefs.current.get(activeResultId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeResultId]);

  useEffect(() => {
    if (!visible) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const root = rootRef.current;
      const target = event.target as Node | null;

      if (target !== searchInputRef.current) {
        searchInputRef.current?.blur();
      }

      if (root === null || root.contains(target)) {
        return;
      }

      closeQuickPlace(appHost);
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [appHost, visible]);

  if (!visible || anchor === null) {
    return null;
  }

  const popupStyle = resolvePopupStyle(anchor.x, anchor.y);
  const favoriteSlots = Array.from({ length: QUICK_PLACE_FAVORITE_LIMIT }, (_, index) => {
    const id = favorites[index];
    if (id == null) return null;
    // 其他工业模式的收藏保留专用槽位，同模式下受地块限制的收藏沿用空槽显示。
    if (currentBaseId !== null && !isEntityAvailableForBase(id, currentBaseId)) return id;
    return availableEntityIds.has(id) ? id : null;
  });

  // AI-REMOVED 2026-08-30:
  // Reason: 快速放置固定按键必须通过 GestureActionRouter 执行，避免组件内形成独立输入层和触发规则。
  // Trigger: ST2-RQ-020 运行时与冲突系统使用同一可执行 Route。
  // Evidence: quick-place.close、favorite-*、result-*、confirm Route 已覆盖下方全部旧分支。
  // Replacement: quick-place-gesture-module.ts shortcutRoutes
  // Risk: 键盘事件改由 native event 进入 Adapter；真实浏览器三档验证已覆盖捕获链路。
  // Human Review: Required
  //
  // Original code:
  /*
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeQuickPlace(appHost);
      return;
    }

    const slotIndex = resolveQuickPlaceSlotIndexFromKey({
      code: event.code,
      key: event.key,
      modifiers: {
        alt: event.altKey,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        shift: event.shiftKey,
      },
    });
    if (slotIndex !== null) {
      const deviceId = favorites[slotIndex];
      if (deviceId !== null && deviceId !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        selectDevice(deviceId, {
          source: "mouse",
          button: 0,
          altKey: event.altKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
          sourceEvent: event.nativeEvent,
        });
        return;
      }
    }

    if (event.target !== searchInputRef.current || event.nativeEvent.isComposing) {
      return;
    }

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (filteredEntries.length === 0) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      moveActiveResult(event.key === "ArrowDown" ? 1 : -1);
      return;
    }

    if (event.key !== "Enter") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const activeEntry = activeResultId === null
      ? filteredEntries[0]
      : filteredEntries.find((entry) => entry.id === activeResultId) ?? filteredEntries[0];
    if (activeEntry === undefined) {
      return;
    }

    selectDevice(activeEntry.id, {
      source: "mouse",
      button: 0,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      sourceEvent: event.nativeEvent,
    });
  }

  function moveActiveResult(delta: -1 | 1): void {
    setActiveResultId((currentId) => {
      if (filteredEntries.length === 0) {
        return null;
      }

      const currentIndex = currentId === null
        ? -1
        : filteredEntries.findIndex((entry) => entry.id === currentId);
      if (currentIndex < 0) {
        return delta > 0
          ? filteredEntries[0]?.id ?? null
          : filteredEntries.at(-1)?.id ?? null;
      }

      const nextIndex = clamp(currentIndex + delta, 0, filteredEntries.length - 1);
      return filteredEntries[nextIndex]?.id ?? null;
    });
  }
  */
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (appHost.gestureAdapter.handleKeyDown(event.nativeEvent)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function handleKeyUp(event: KeyboardEvent<HTMLDivElement>) {
    if (appHost.gestureAdapter.handleKeyUp(event.nativeEvent)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function selectDevice(deviceId: string, options: {
    readonly source: "mouse" | "touch";
    readonly button?: number;
    readonly altKey: boolean;
    readonly ctrlKey: boolean;
    readonly metaKey: boolean;
    readonly shiftKey: boolean;
    readonly sourceEvent: unknown;
  }): void {
    closeQuickPlace(appHost);
    triggerQuickPlaceDeviceSelection({
      appHost,
      deviceId,
      source: options.source,
      button: options.button,
      altKey: options.altKey,
      ctrlKey: options.ctrlKey,
      metaKey: options.metaKey,
      shiftKey: options.shiftKey,
      sourceEvent: options.sourceEvent,
    });
  }

  function selectDeviceFromPointer(deviceId: string, event: ReactPointerEvent<HTMLButtonElement>): void {
    if (suppressPointerSelectionRef.current) {
      suppressPointerSelectionRef.current = false;
      return;
    }

    selectDevice(deviceId, {
      source: event.pointerType === "mouse" ? "mouse" : "touch",
      button: event.button,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      sourceEvent: event.nativeEvent,
    });
  }

  function handleSelectablePointerDown(event: ReactPointerEvent<HTMLButtonElement>): void {
    suppressPointerSelectionRef.current = false;
    preventTouchPointerCompatibilityMouseEvents(event);
  }

  function selectDeviceFromKeyboardClick(deviceId: string, event: ReactMouseEvent<HTMLButtonElement>): void {
    if (event.detail !== 0) {
      return;
    }

    selectDevice(deviceId, {
      source: "mouse",
      button: 0,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      sourceEvent: event.nativeEvent,
    });
  }

  function writeDragPayload(event: DragEvent<HTMLElement>, payload: QuickPlaceDragPayload): void {
    event.stopPropagation();
    activeDragPayloadRef.current = payload;
    updateDropTargetIndex(null);
    suppressPointerSelectionRef.current = true;
    event.dataTransfer.effectAllowed = "copyMove";
    event.dataTransfer.setData(QUICK_PLACE_DRAG_FORMAT, JSON.stringify(payload));
  }

  function updateDropTargetIndex(index: number | null): void {
    dropTargetIndexRef.current = index;
    setDropTargetIndex(index);
  }

  function commitFavorites(nextFavorites: readonly (string | null)[]): void {
    runInAction(() => {
      appHost.internalState.workbench.quickPlaceFavoriteEntityIds =
        normalizeQuickPlaceFavorites(nextFavorites, registeredEntityIds);
    });
  }

  function handleFavoriteDrop(event: DragEvent<HTMLElement>, slotIndex: number): void {
    event.preventDefault();
    event.stopPropagation();

    const payload = readDragPayload(event) ?? activeDragPayloadRef.current;
    if (payload === null) {
      return;
    }

    favoriteDropHandledRef.current = true;
    updateDropTargetIndex(null);
    commitDragPayloadAtSlot(payload, slotIndex);
  }

  function commitDragPayloadAtSlot(payload: QuickPlaceDragPayload, slotIndex: number): void {
    const currentDeviceId = favoriteSlots[slotIndex];
    if (
      !availableEntityIds.has(payload.deviceId)
      || (currentDeviceId != null && !availableEntityIds.has(currentDeviceId))
      || (payload.source === "favorite" && favorites[payload.index] !== payload.deviceId)
    ) {
      return;
    }
    const nextFavorites = payload.source === "favorite"
      ? moveQuickPlaceFavoriteToSlot(favorites, payload.index, slotIndex)
      : placeQuickPlaceFavoriteAtSlot(favorites, payload.deviceId, slotIndex);

    commitFavorites(nextFavorites);
  }

  function finishDrag(): void {
    activeDragPayloadRef.current = null;
    favoriteDropHandledRef.current = false;
    setDraggingFavoriteIndex(null);
    updateDropTargetIndex(null);
  }

  function commitPendingDropAtDragEnd(): void {
    const payload = activeDragPayloadRef.current;
    const targetIndex = dropTargetIndexRef.current;
    if (favoriteDropHandledRef.current || payload === null || targetIndex === null) {
      return;
    }

    commitDragPayloadAtSlot(payload, targetIndex);
  }

  function handleMenuDragEnd(event: DragEvent<HTMLElement>): void {
    event.stopPropagation();
    commitPendingDropAtDragEnd();
    finishDrag();
  }

  function handleFavoriteDragEnd(event: DragEvent<HTMLElement>, slotIndex: number): void {
    event.stopPropagation();

    const droppedOnFavoriteSlot = favoriteDropHandledRef.current || dropTargetIndexRef.current !== null;
    commitPendingDropAtDragEnd();
    finishDrag();
    if (droppedOnFavoriteSlot || isPointInsideElement(event, favoritesRef.current)) {
      return;
    }

    commitFavorites(removeQuickPlaceFavoriteAtSlot(favorites, slotIndex));
  }

  return (
    <div
      aria-label={t("workbench.quickPlace.title")}
      className={cm(styles, "quick-place-popup panel-surface")}
      onKeyDownCapture={handleKeyDown}
      onKeyUpCapture={handleKeyUp}
      ref={rootRef}
      role="dialog"
      style={popupStyle}
    >
      <section
        aria-label={t("workbench.quickPlace.favoritesLabel")}
        className={cm(styles, "quick-place-favorites")}
        ref={favoritesRef}
      >
        {favoriteSlots.map((deviceId, index) => {
          const entry = deviceId === null ? null : entryById.get(deviceId) ?? null;
          const unavailable = deviceId !== null && entry === null;
          const variant = entry === null ? undefined : variantById.get(entry.id);
          const shortcut = QUICK_PLACE_SLOT_SHORTCUTS[index];
          const label = entry === null
            ? `${t(unavailable ? "workbench.quickPlace.unavailableFavorite" : "workbench.quickPlace.emptyFavorite")} ${shortcut}`
            : `${shortcut} ${entry.name}${variant === undefined ? "" : ` · ${t(variant.longNameKey)}`}`;

          return (
            <button
              aria-label={label}
              className={cm(
                styles,
                "quick-place-favorite-slot",
                deviceId === null && "is-empty",
                draggingFavoriteIndex === index && "is-dragging",
                !unavailable && dropTargetIndex === index && "is-drop-target",
              )}
              disabled={unavailable}
              draggable={entry !== null}
              key={shortcut}
              onClick={(event) => {
                if (entry !== null) {
                  selectDeviceFromKeyboardClick(entry.id, event);
                }
              }}
              onPointerDown={handleSelectablePointerDown}
              onPointerUp={(event) => {
                if (entry !== null) {
                  selectDeviceFromPointer(entry.id, event);
                }
              }}
              onDragOver={(event) => {
                updateDropTargetIndex(index);
                if (unavailable) {
                  event.dataTransfer.dropEffect = "none";
                  return;
                }
                event.preventDefault();
                event.dataTransfer.dropEffect = draggingFavoriteIndex === null ? "copy" : "move";
              }}
              onDragEnter={() => updateDropTargetIndex(index)}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  if (dropTargetIndexRef.current === index) {
                    updateDropTargetIndex(null);
                  }
                }
              }}
              onDragEnd={(event) => {
                if (entry !== null) {
                  handleFavoriteDragEnd(event, index);
                }
              }}
              onDragStart={(event) => {
                if (entry !== null) {
                  favoriteDropHandledRef.current = false;
                  setDraggingFavoriteIndex(index);
                  writeDragPayload(event, {
                    source: "favorite",
                    deviceId: entry.id,
                    index,
                  });
                }
              }}
              onDrop={(event) => handleFavoriteDrop(event, index)}
              title={label}
              type="button"
            >
              <span className={cm(styles, "quick-place-favorite-shortcut")}>{shortcut}</span>
              {entry === null ? null : (
                <img
                  alt=""
                  className={cm(styles, "quick-place-device-icon")}
                  draggable={false}
                  src={entry.iconSrc}
                />
              )}
              {variant === undefined ? null : (
                <span
                  aria-hidden="true"
                  className={cm(styles, "quick-place-variant-badge")}
                  data-entity-variant-name={variant.variantName}
                  style={resolveQuickPlaceVariantIconStyle(variant.iconPath)}
                />
              )}
            </button>
          );
        })}
      </section>

      <section className={cm(styles, "quick-place-menu")}>
        <header className={cm(styles, "quick-place-menu-header")}>
          <h2>{t("workbench.quickPlace.title")}</h2>
          <input
            aria-activedescendant={activeResultId === null ? undefined : `${deviceListId}-${activeResultId}`}
            aria-autocomplete="list"
            aria-controls={deviceListId}
            aria-expanded="true"
            aria-label={t("workbench.quickPlace.searchPlaceholder")}
            className={cm(styles, "quick-place-search-input")}
            onChange={(event) => {
              const nextSearchQuery = event.currentTarget.value;
              // AI-REMOVED 2026-08-30:
              // Reason: activeResultId 已迁入可供 Shortcut Route 与 UI 共享的 MobX runtime。
              // Trigger: ST2-RQ-020 快速放置键盘 Route 统一。
              // Evidence: quickPlace.activeResultId 由 Route 更新，组件只负责展示。
              // Replacement: runtime.activeResultId assignment below
              // Risk: Low
              // Human Review: Required
              //
              // Original code:
              // setActiveResultId(null);
              runInAction(() => {
                runtime.activeResultId = null;
                runtime.searchQuery = nextSearchQuery;
              });
            }}
            placeholder={t("workbench.quickPlace.searchPlaceholder")}
            ref={searchInputRef}
            role="combobox"
            type="search"
            value={runtime.searchQuery}
          />
        </header>
        <div className={cm(styles, "quick-place-device-list")} id={deviceListId} role="listbox">
          {filteredEntries.length === 0 ? (
            <div className={cm(styles, "quick-place-empty-results")}>
              {t("workbench.quickPlace.emptyResults")}
            </div>
          ) : filteredEntries.map((entry) => {
            const variant = variantById.get(entry.id);
            const label = `${entry.name}${variant === undefined ? "" : ` · ${t(variant.longNameKey)}`}`;
            return (
              <button
                aria-label={label}
                aria-selected={activeResultId === entry.id}
                className={cm(
                  styles,
                  "quick-place-device-button",
                  activeResultId === entry.id && "is-active",
                  variant !== undefined && "has-variant",
                )}
                draggable
                id={`${deviceListId}-${entry.id}`}
                key={entry.id}
                onClick={(event) => selectDeviceFromKeyboardClick(entry.id, event)}
                onDragEnd={handleMenuDragEnd}
                onPointerDown={handleSelectablePointerDown}
                onPointerUp={(event) => selectDeviceFromPointer(entry.id, event)}
                ref={(element) => {
                  if (element === null) {
                    deviceButtonRefs.current.delete(entry.id);
                  } else {
                    deviceButtonRefs.current.set(entry.id, element);
                  }
                }}
                role="option"
                onDragStart={(event) => {
                  favoriteDropHandledRef.current = false;
                  setDraggingFavoriteIndex(null);
                  writeDragPayload(event, {
                    source: "menu",
                    deviceId: entry.id,
                  });
                }}
                title={label}
                type="button"
              >
                <img
                  alt=""
                  className={cm(styles, "quick-place-device-icon")}
                  draggable={false}
                  src={entry.iconSrc}
                />
                <span className={cm(styles, "quick-place-device-name")}>{entry.name}</span>
                {variant === undefined ? null : (
                  <span
                    aria-hidden="true"
                    className={cm(styles, "quick-place-variant-badge")}
                    data-entity-variant-name={variant.variantName}
                    style={resolveQuickPlaceVariantIconStyle(variant.iconPath)}
                  />
                )}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
});

function resolveQuickPlaceVariantIconStyle(iconPath: string): CSSProperties {
  const maskImage = `url("${createPublicAssetUrl(iconPath)}")`;
  return { maskImage, WebkitMaskImage: maskImage };
}

function closeQuickPlace(appHost: AppHost): void {
  runInAction(() => {
    appHost.mainCanvas.state.runtime.quickPlace.visible = false;
    appHost.mainCanvas.state.runtime.quickPlace.anchor = null;
    appHost.mainCanvas.state.runtime.quickPlace.searchQuery = "";
    appHost.mainCanvas.state.runtime.quickPlace.openSource = null;
    appHost.mainCanvas.state.runtime.quickPlace.activeResultId = null;
  });
}

function readDragPayload(event: DragEvent<HTMLElement>): QuickPlaceDragPayload | null {
  const raw = event.dataTransfer.getData(QUICK_PLACE_DRAG_FORMAT);
  if (raw === "") {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.deviceId !== "string") {
      return null;
    }

    if (parsed.source === "menu") {
      return {
        source: "menu",
        deviceId: parsed.deviceId,
      };
    }

    if (parsed.source === "favorite" && typeof parsed.index === "number") {
      return {
        source: "favorite",
        deviceId: parsed.deviceId,
        index: parsed.index,
      };
    }
  } catch {
    return null;
  }

  return null;
}

function isPointInsideElement(event: DragEvent<HTMLElement>, element: HTMLElement | null): boolean {
  if (element === null) {
    return false;
  }

  const rect = element.getBoundingClientRect();
  return (
    event.clientX >= rect.left
    && event.clientX <= rect.right
    && event.clientY >= rect.top
    && event.clientY <= rect.bottom
  );
}

function resolvePopupStyle(anchorX: number, anchorY: number): CSSProperties {
  const viewportMargin = 8;
  const popupPaddingBlock = 20;
  const popupPaddingInline = 20;
  const contentGap = 10;
  const favoriteRows = 5;
  const favoriteGap = 8;
  const favoriteMinSlotSize = 50;
  const favoriteMaxSlotSize = 64;
  const menuMinWidth = 278;
  const menuMaxWidth = 418;
  const minHeight = popupPaddingBlock + favoriteRows * favoriteMinSlotSize + (favoriteRows - 1) * favoriteGap;
  const maxHeight = popupPaddingBlock + favoriteRows * favoriteMaxSlotSize + (favoriteRows - 1) * favoriteGap;
  const height = Math.min(maxHeight, Math.max(minHeight, window.innerHeight - viewportMargin * 2));
  const favoriteSlotSize = (height - popupPaddingBlock - (favoriteRows - 1) * favoriteGap) / favoriteRows;
  const favoriteColumnWidth = favoriteSlotSize * 2 + favoriteGap;
  const minWidth = popupPaddingInline + favoriteColumnWidth + contentGap + menuMinWidth;
  const maxWidth = popupPaddingInline + favoriteColumnWidth + contentGap + menuMaxWidth;
  const width = Math.min(maxWidth, Math.max(minWidth, window.innerWidth - viewportMargin * 2));
  const left = clamp(anchorX - favoriteColumnWidth - 10, 8, window.innerWidth - width - 8);
  const top = clamp(anchorY - 20, viewportMargin, window.innerHeight - height - viewportMargin);

  return {
    "--quick-place-favorite-column-width": `${favoriteColumnWidth}px`,
    "--quick-place-favorite-slot-size": `${favoriteSlotSize}px`,
    height,
    left,
    top,
    width,
  } as CSSProperties;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function arraysEqual(left: readonly (string | null)[], right: readonly (string | null)[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((value, index) => value === right[index]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
