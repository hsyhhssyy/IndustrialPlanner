import { useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { observer } from "mobx-react-lite";
import { getEmbedSupplyKey, type BlueprintEmbedLayoutDrag, type BlueprintEmbedSupply, type EmbedInteractiveSupplyTarget, type EmbedSupplySelection } from "../embed";
import type { AppHost } from "../host";
import { createDefaultDialogStateForKey } from "../state";
import { rotateGridEdge, resolveGridEdgeDelta } from "@/shared/geometry/port";
import { DialogShell } from "./shared/dialog-shell";

export const BlueprintEmbedSupplyMarkers = observer(function BlueprintEmbedSupplyMarkers({
  appHost, targets, selections, open, suspended, layoutDrag,
}: {
  appHost: AppHost;
  targets: readonly EmbedInteractiveSupplyTarget[];
  selections: readonly EmbedSupplySelection[];
  open(target: EmbedInteractiveSupplyTarget): void;
  suspended: boolean;
  layoutDrag?: BlueprintEmbedLayoutDrag;
}) {
  const view = appHost.mainCanvas.view;
  const viewport = view.state.clientRect;
  const rotation = view.state.displayRotation;
  const t = appHost.actions.translate;
  const established = new Set(selections.map(getEmbedSupplyKey));
  return targets.flatMap(supplyTarget => {
    const target = layoutDrag?.getSupplyTarget(supplyTarget) ?? supplyTarget;
    if (target.kind !== "fluid") return [];
    const cell = view.queries.findClientRectForGridCell(target.position);
    if (!cell) return [];
    const direction = resolveGridEdgeDelta(rotateGridEdge(target.edge, rotation));
    const x = cell.left + (1 + direction.x) * cell.width / 2 - viewport.left;
    const y = cell.top + (1 + direction.y) * cell.height / 2 - viewport.top;
    if (x < 0 || y < 0 || x > viewport.width || y > viewport.height) return [];
    const key = getEmbedSupplyKey(target);
    const resolved = established.has(key);
    return [<button type="button"
      key={key}
      className="blueprint-embed-supply-marker"
      aria-label={t("embed.supply.title")}
      tabIndex={suspended ? -1 : 0}
      data-supply-target={key}
      data-entity-id={target.entityId}
      data-port-id={target.portId}
      data-resolved={resolved}
      style={{ left: x, top: y }}
      onClick={event => { if (!suspended && event.detail === 0) open(target); }}
    />];
  });
});

export const BlueprintEmbedSupplyInspector = observer(function BlueprintEmbedSupplyInspector({
  appHost, target, supply, selections, onSelections, close,
}: {
  appHost: AppHost;
  target: EmbedInteractiveSupplyTarget;
  supply: BlueprintEmbedSupply;
  selections: readonly EmbedSupplySelection[];
  onSelections(next: readonly EmbedSupplySelection[]): void;
  close(): void;
}) {
  const key = getEmbedSupplyKey(target);
  const current = selections.find(selection => getEmbedSupplyKey(selection) === key);
  const [draftItem, setDraftItem] = useState(current?.itemId ?? "");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [copied, setCopied] = useState(false);
  const [copyField, setCopyField] = useState<string | null>(null);
  const copyInputRef = useRef<HTMLInputElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const [dialogState] = useState(() => {
    const state = createDefaultDialogStateForKey("inspector");
    state.visible = true;
    return state;
  });
  const t = appHost.actions.translate;
  const theme = appHost.state.theme;
  const style = Object.fromEntries(Object.entries(theme.colors).map(([color, value]) => [`--${color}`, value])) as CSSProperties;
  const title = target.kind === "plant" ? t("embed.supply.plantTitle") : t("embed.supply.title");
  const itemName = (itemId: string) => {
    const item = appHost.workspace.registry.queries.findItemDefinition(itemId);
    return item ? t(item.nameKey) : itemId;
  };
  useLayoutEffect(() => { selectRef.current?.focus(); }, []);

  async function update(itemId: string | null | undefined) {
    if (busy.current || current?.itemId === itemId || (typeof itemId === "string" && !target.itemIds.includes(itemId))) return;
    const next = selections.filter(selection => getEmbedSupplyKey(selection) !== key);
    if (target.kind === "fluid" && itemId !== undefined) {
      next.push({ kind: "fluid", entityId: target.entityId, portId: target.portId, itemId });
    } else if (target.kind === "plant" && typeof itemId === "string") {
      next.push({ kind: "plant", entityId: target.entityId, itemId });
    }
    busy.current = true;
    setPending(true);
    setError("");
    setCopied(false);
    setCopyField(null);
    try {
      supply.createUrl(next);
      await supply.apply(target, itemId);
      const href = supply.createUrl(next, window.location.href);
      onSelections(next);
      setDraftItem(itemId ?? "");
      try {
        window.history.replaceState(window.history.state, "", href);
      } catch {
        setError(t("embed.supply.urlFailed"));
        setCopyField(href.href);
        return;
      }
      supply.onUrlChanged?.(href.href);
    } catch {
      setError(t("embed.supply.updateFailed"));
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (draftItem) void update(draftItem);
  }

  async function copyUrl() {
    const href = supply.createUrl(selections, window.location.href).href;
    setCopied(false);
    try {
      if (!navigator.clipboard) throw new Error();
      await navigator.clipboard.writeText(href);
      setCopied(true);
    } catch {
      setCopyField(href);
      requestAnimationFrame(() => copyInputRef.current?.select());
    }
  }

  return <div style={{ ...style, colorScheme: theme.colorScheme, color: "var(--text-0)" }}>
  <DialogShell
    dialogKey="inspector"
    dialogState={dialogState}
    title={title}
    titleId="embed-supply-inspector-title"
    closeTitle={t("action.close")}
    maximizeTitle={t("dialog.maximize")}
    restoreTitle={t("dialog.restore")}
    onClose={() => { if (!busy.current) close(); }}
    onToggleMaximized={() => undefined}
    showMaximizeButton={false}
    shellStyle={{ width: "min(420px, 94vw)", height: "auto", maxHeight: "90vh" }}
  >
    <form className="blueprint-embed-supply-form" onSubmit={submit}>
      <select ref={selectRef} aria-label={title} name="embed-supply-item" value={draftItem} disabled={pending}
        onChange={event => setDraftItem(event.currentTarget.value)}>
        <option value="" disabled>{current?.itemId === null ? t("embed.supply.none") : t("embed.supply.choose")}</option>
        {target.itemIds.map(itemId => <option value={itemId} key={itemId}>{itemName(itemId)}</option>)}
      </select>
      <div className="blueprint-embed-supply-actions">
        <button type="submit" data-embed-supply-action="apply" disabled={pending || !draftItem || current?.itemId === draftItem}>
          {t("embed.supply.apply")}
        </button>
        {target.kind === "fluid" ? <>
          <button type="button" data-embed-supply-action="none" disabled={pending || current?.itemId === null}
            onClick={() => void update(null)}>{t("embed.supply.none")}</button>
          <button type="button" data-embed-supply-action="auto" disabled={pending || current === undefined}
            onClick={() => void update(undefined)}>{t("embed.supply.auto")}</button>
        </> : null}
      </div>
      <button type="button" data-embed-supply-action="copy" disabled={pending} onClick={() => void copyUrl()}>
        {t("embed.supply.copy")}
      </button>
      {copied ? <span role="status">{t("embed.supply.copied")}</span> : null}
      {copyField ? <input ref={copyInputRef} type="url" readOnly value={copyField} aria-label={t("embed.supply.link")}
        onFocus={event => event.currentTarget.select()} /> : null}
      {error ? <p role="alert">{error}</p> : null}
    </form>
  </DialogShell>
  </div>;
});
