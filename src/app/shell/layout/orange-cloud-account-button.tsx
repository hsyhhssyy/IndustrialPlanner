import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import CircleUserRound from "~icons/lucide/circle-user-round";
import type { AppHost } from "@/app/host/app-host";
import { cm } from "@/app/shell/shared/css-module-class";
import {
  dismissOrangeCloudExpiryDialog, dismissOrangeCloudNotice, monitorOrangeCloudLogin, orangeCloudErrorMessage,
  readOrangeCloudAccount, readOrangeCloudDisplay, observeOrangeCloudUsage, reportOrangeCloudError,
  setOrangeCloudSyncEnabled, subscribeToOrangeCloudAccount, subscribeToOrangeCloudDisplay,
} from "@/shared/storage/orange-cloud-account";
import { logoutYituliu, startYituliuLogin } from "@/shared/storage/yituliu-session";
import rail from "@/app/shell/app-shell.module.scss";
import styles from "./orange-cloud-account-button.module.scss";

const categories = [
  ["blueprints", "orangeCloud.usage.blueprints"],
  ["bases", "orangeCloud.usage.bases"],
  ["modules", "moduleBalancing.customModules"],
  ["canvases", "orangeCloud.usage.canvases"],
  ["planning", "toolboxDialog.tab.productionPlanning"],
  ["unknown", "orangeCloud.usage.unknown"],
  ["available", "orangeCloud.usage.available"],
] as const;

function bytes(value: number): string {
  if (value < 1024) return value + " B";
  if (value < 1024 * 1024) return Number((value / 1024).toFixed(2)) + " KiB";
  return Number((value / (1024 * 1024)).toFixed(2)) + " MiB";
}

function AccountAvatar({ avatar }: { avatar: string | null }) {
  const [failed, setFailed] = useState(false);
  return <span className={styles.avatar}>
    {avatar && !failed
      ? <img src={avatar} referrerPolicy="no-referrer" alt="" onError={() => setFailed(true)} />
      : <CircleUserRound aria-hidden="true" />}
  </span>;
}

export function OrangeCloudAccountButton({ appHost }: { appHost: AppHost }) {
  const t = appHost.actions.translate;
  const account = useSyncExternalStore(subscribeToOrangeCloudAccount, readOrangeCloudAccount);
  const { quota, quotaStatus, usage, usageStatus, notices, expiredDialog } = useSyncExternalStore(subscribeToOrangeCloudDisplay, readOrangeCloudDisplay);
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<"login" | "sync" | "logout" | null>(null);
  const [position, setPosition] = useState({ left: 8, bottom: 8 });
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const expiry = useRef<HTMLDialogElement>(null);
  const id = useId();
  const open = account.sessionId !== null && openedFor === account.sessionId;
  const showBubble = account.modeEnabled && (open || notices.length > 0);
  const percent = quota && quota.limitBytes > 0 ? 100 * quota.usedBytes / quota.limitBytes : quota?.usedBytes ? 100 : 0;

  const roundedPercent = Number(percent.toFixed(2));
  const percentText = percent > 100 && roundedPercent === 100 ? ">100%" : roundedPercent + "%";
  const overQuota = quota !== null && quota.usedBytes > quota.limitBytes;
  const displayCapacity = quota ? Math.max(quota.usedBytes, quota.limitBytes) : 0;
  const usageSummary = quota ? t("orangeCloud.usage.summary")
    .replace("{used}", bytes(quota.usedBytes)).replace("{limit}", bytes(quota.limitBytes)).replace("{percent}", percentText)
    + (overQuota ? " " + t("orangeCloud.usage.overQuota") : "") : "";

  useEffect(monitorOrangeCloudLogin, []);
  useLayoutEffect(() => {
    if (expiredDialog && account.modeEnabled && !expiry.current?.open) expiry.current?.showModal();
  }, [expiredDialog, account.modeEnabled]);

  useLayoutEffect(() => {
    if (!showBubble) return;
    const positionBubble = () => {
      const anchor = button.current?.getBoundingClientRect();
      const popover = panel.current;
      if (!anchor || !popover) return;
      setPosition({
        left: Math.max(8, Math.min(anchor.right + 8, window.innerWidth - popover.offsetWidth - 8)),
        bottom: Math.max(8, Math.min(window.innerHeight - anchor.bottom, window.innerHeight - popover.offsetHeight - 8)),
      });
    };
    positionBubble();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(positionBubble);
    if (panel.current) observer?.observe(panel.current);
    window.addEventListener("resize", positionBubble);
    window.addEventListener("scroll", positionBubble, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", positionBubble);
      window.removeEventListener("scroll", positionBubble, true);
    };
  }, [showBubble, open, notices.length]);

  useLayoutEffect(() => {
    if (open) return observeOrangeCloudUsage();
  }, [open, account.sessionId]);

  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const outside = (event: PointerEvent | FocusEvent) => {
      if (event.target instanceof Node && !button.current?.contains(event.target) && !panel.current?.contains(event.target)) {
        setOpenedFor(null);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpenedFor(null);
      button.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open, account.sessionId]);

  if (!account.modeEnabled) return null;
  const label = account.name ?? t("orangeCloud.login");
  const run = async (action: "login" | "sync" | "logout", task: () => Promise<void>) => {
    const sessionId = account.sessionId;
    setBusy(action);
    try { await task(); }
    catch (error) {
      const active = readOrangeCloudAccount();
      if (active.sessionId === sessionId || (action === "logout" && !active.sessionId)) {
        reportOrangeCloudError(orangeCloudErrorMessage(error));
      }
    } finally { setBusy(null); }
  };
  const login = () => { void run("login", startYituliuLogin); };
  const openAccount = () => {
    if (!account.sessionId) { login(); return; }
    if (open) { setOpenedFor(null); return; }
    setOpenedFor(account.sessionId);
    // AI-REMOVED 2026-12-04:
    // Reason: 气泡可见期间统一观察本账号的配额与分项。
    // Trigger: REQ-021 独立打开与同步刷新不能重复查询。
    // Evidence: open 对应的 effect 绑定当前会话与关闭清理。
    // Replacement: observeOrangeCloudUsage
    // Risk: Low
    // Human Review: Required
    // Original code:
    // void refreshOrangeCloudQuota();
  };
  return <>
    <button ref={button} type="button" aria-label={label} title={label} data-orange-cloud-account
      aria-expanded={account.sessionId ? open : undefined} aria-controls={open ? id : undefined}
      aria-haspopup={account.sessionId ? "dialog" : undefined} disabled={busy === "login" && !account.sessionId}
      className={cm(rail, open ? "rail-button rail-button-utility is-active" : "rail-button rail-button-utility")}
      onClick={openAccount}>
      <AccountAvatar key={JSON.stringify([account.sessionId, account.avatar])} avatar={account.avatar} />
      <span className={cm(rail, "rail-button-label")}>{t(account.sessionId ? "orangeCloud.accountShort" : "orangeCloud.login")}</span>
    </button>
    {showBubble && createPortal(<div id={id} ref={panel} data-orange-cloud-bubble role={open ? "dialog" : undefined} tabIndex={-1}
      aria-label={open ? t("orangeCloud.account") : undefined} style={position} className={styles.popover}>
      {open && <>
        <strong className={styles.accountName}>{account.name}</strong>
        <div className={styles.heading}>
          <strong>{t("yituliu.quota")}</strong>
          {quota && <span>{percentText}</span>}
        </div>
        {quota ? <>
          {/* AI-REMOVED 2026-12-04:
              Reason: 单色进度无法显示分类和剩余容量。
              Trigger: REQ-021 按总容量展示各分类。
              Evidence: progress 只支持单值。
              Replacement: 下方分段 meter 与分类图例。
              Risk: Low
              Human Review: Required
              Original code:
              <progress className={styles.meter} aria-label={t("yituliu.quota")} value={Math.min(100, percent)} max={100} />
          */}
          <div className={styles.meter} data-orange-cloud-usage-bar role="meter" aria-label={t("yituliu.quota")}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percent)} aria-valuetext={usageSummary}>
            {usage && categories.map(([key]) => {
              const size = key === "available" && overQuota ? 0 : usage[key];
              return <span key={key} aria-hidden="true" data-usage-segment={key} data-usage-color={key}
                style={{width: (displayCapacity > 0 ? size / displayCapacity * 100 : 0) + "%"}} />;
            })}
          </div>
          <span className={styles.bytes} title={quota.usedBytes + " / " + quota.limitBytes + " B"}>
            {bytes(quota.usedBytes)} / {bytes(quota.limitBytes)}
            {overQuota && <strong className={styles.overQuota}> · {t("orangeCloud.usage.overQuota")}</strong>}
          </span>
          {usage && <ul className={styles.legend} aria-label={t("yituliu.quota")}>
            {categories.map(([key, labelKey]) => <li key={key} data-usage-category={key} data-bytes={usage[key]}>
              <i aria-hidden="true" data-usage-color={key} /><span>{t(labelKey)}</span>
              <span className={styles.amount} title={usage[key] + " B"}>{bytes(usage[key])}</span>
            </li>)}
          </ul>}
          {usageStatus === "loading" || usageStatus === "error" ? <span className={styles.detailStatus} role="status">
            {t(usageStatus === "error" ? "orangeCloud.usage.unavailable" : "orangeCloud.usage.loading")}
          </span> : null}
          <p className={styles.estimate}>{t("orangeCloud.usage.estimate")}</p>
        </> : <span role="status" className={styles.bytes}>{t(quotaStatus === "error" ? "orangeCloud.quotaUnavailable" : "orangeCloud.quotaLoading")}</span>}
        <div className={styles.actions}>
          <button type="button" aria-pressed={account.syncEnabled} disabled={!account.syncEnabled && account.registryBlocksSync}
            onClick={() => {
              try { setOrangeCloudSyncEnabled(!account.syncEnabled); }
              catch (error) { reportOrangeCloudError(orangeCloudErrorMessage(error)); }
            }}>{t(account.syncEnabled ? "yituliu.stop" : "orangeCloud.enableSync")}</button>
          <button type="button" disabled={!account.canSync || busy === "sync" || !appHost.workspace.sync}
            onClick={() => { const sync = appHost.workspace.sync; if (sync) void run("sync", () => sync.actions.syncNow()); }}>
            {t("yituliu.syncNow")}
          </button>
          <button type="button" disabled={busy === "logout"} onClick={() => { setOpenedFor(null); void run("logout", logoutYituliu); }}>
            {t("orangeCloud.logout")}
          </button>
        </div>
      </>}
      {notices.map(notice => <div key={notice.id} className={styles.notice} role="alert">
        <span>{notice.message}</span>
        <button type="button" aria-label={t("action.close")} onClick={() => dismissOrangeCloudNotice(notice.id)}>×</button>
      </div>)}
    </div>, document.body)}
    {expiredDialog && createPortal(<dialog className={styles.expired} ref={expiry} aria-labelledby={id + "-expired"}
      onCancel={dismissOrangeCloudExpiryDialog} onClose={dismissOrangeCloudExpiryDialog}>
      <p id={id + "-expired"}>{t("orangeCloud.expired")}</p>
      <div className={styles.actions}>
        <button type="button" onClick={dismissOrangeCloudExpiryDialog}>{t("action.close")}</button>
        <button type="button" onClick={() => { dismissOrangeCloudExpiryDialog(); login(); }}>{t("orangeCloud.login")}</button>
      </div>
    </dialog>, document.body)}
  </>;
}
