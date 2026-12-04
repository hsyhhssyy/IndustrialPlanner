import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { AppHost } from "@/app/host/app-host";
import { readOrangeCloudAccount, reportOrangeCloudError, subscribeToOrangeCloudAccount } from "@/shared/storage/orange-cloud-account";
import { readOrangeBusinessDirectory, refreshOrangeBusinessSelection, refreshOrangeBusiness, type OrangeBusinessTarget, type OrangeBusinessSelection, isOrangeBusinessBusy, subscribeOrangeBusinessBusy, type OrangeBusinessCollection } from "@/shared/storage/orange-cloud-business-access";
import { reportStorageFailure } from "@/shared/storage/storage-failure";
import { WorkbenchIcon } from "./workbench-icons";
import { cm } from "./css-module-class";
import styles from "../app-shell.module.scss";

import { orangeCloudAssetKey, subscribeOrangeCloudCommits, type OrangeCloudView } from "@/shared/storage/orange-cloud-data";

const ModuleDirectory = createContext<{
  view: OrangeCloudView | null;
  canvasId: string | null;
  refresh(): Promise<void>;
  openCanvas(id: string): Promise<void>;
}>({
  view: null, canvasId: null, refresh: async () => {}, openCanvas: async () => {},
});

export function useOrangeModuleDirectory() { return useContext(ModuleDirectory); }

/** 当前画布及其实际引用的自定义模块共同参与配平。 */
export function orangeCanvasTargets(id: string, view: OrangeCloudView, drafts: Parameters<OrangeBusinessSelection>[1]): OrangeBusinessTarget[] {
  const key = orangeCloudAssetKey("module-canvases", id);
  const canvas = view.assets[key];
  if (!canvas || canvas.deletedAt !== null) throw new Error("模块画布已删除。");
  const ids = new Set(canvas.moduleSummary?.moduleIds);
  const draft = drafts.get(key)?.value;
  if (draft && typeof draft === "object" && "stages" in draft && Array.isArray(draft.stages)) {
    for (const stage of draft.stages) {
      if (Array.isArray(stage?.entries)) for (const entry of stage.entries) if (typeof entry?.moduleId === "string") ids.add(entry.moduleId);
    }
  }
  const targets: OrangeBusinessTarget[] = [{collection: "module-canvases", assetId: id}];
  for (const assetId of ids) {
    if (view.assets[orangeCloudAssetKey("custom-modules", assetId)]) targets.push({collection: "custom-modules", assetId});
  }
  return targets;
}

export async function refreshOrangeModuleCanvas(id: string, verified?: OrangeCloudView): Promise<OrangeCloudView | null> {
  return refreshOrangeBusinessSelection((view, drafts) => orangeCanvasTargets(id, view, drafts), verified);
}

const moduleCollections = ["custom-module-folders", "custom-modules", "module-canvas-folders", "module-canvases"] as const;
const plannerCollections = ["custom-module-folders", "custom-modules", "production-planning"] as const;

type Action = (work: () => Promise<void>, finish: () => void, kind: "open" | "save", retryWork?: () => Promise<void>) => void;
const runPanelAction: Action = (work, finish) => {
  if (!readOrangeCloudAccount().canSync) {
    // 普通本机数据已可操作，沿用即时导航与关闭方式。开启云端时才等待在线确认。
    finish();
    return;
  }
  void work().then(finish).catch(error => reportStorageFailure("toolbox", error));
};
const Actions = createContext({ run: runPanelAction, waiting: false });

export function useOrangeBusinessAction(): Action { return useContext(Actions).run; }
export function useOrangeBusinessWaiting(): boolean { return useContext(Actions).waiting; }

interface Props { host: AppHost; area: "modules" | "planner"; children: ReactNode }

export function OrangeBusinessPanel({ host, area, children }: Props) {
  const account = useSyncExternalStore(subscribeToOrangeCloudAccount, readOrangeCloudAccount);
  const [wasCloud, setWasCloud] = useState(account.canSync);
  useEffect(() => {
    if (account.canSync && !wasCloud) queueMicrotask(() => setWasCloud(true));
  }, [account.canSync, wasCloud]);
  if (!account.canSync && !account.modeEnabled && !wasCloud) return <>{children}</>;
  return <VerifiedPanel key={JSON.stringify([account.canSync, account.accountKey, account.sessionId, area])} host={host}
    online={account.canSync} collections={area === "modules" ? moduleCollections : plannerCollections}>{children}</VerifiedPanel>;
}

function VerifiedPanel({ host, online, collections, children }: {
  host: AppHost; online: boolean; collections: readonly OrangeBusinessCollection[]; children: ReactNode;
}) {
  const t = host.actions.translate;
  const saving = useSyncExternalStore(subscribeOrangeBusinessBusy, isOrangeBusinessBusy);
  const [directory, setDirectory] = useState<OrangeCloudView | null>(null);
  const [canvasId, setCanvasId] = useState<string | null>(null);
  const openCanvas = useCallback(async (id: string) => {
    const verified = await refreshOrangeModuleCanvas(id);
    if (verified) { setDirectory(verified); setCanvasId(id); }
  }, []);
  const refreshDirectory = useCallback(async () => { setDirectory(await readOrangeBusinessDirectory()); }, []);
  useEffect(() => {
    if (!online || collections !== moduleCollections) return;
    return subscribeOrangeCloudCommits((_id, view) => {
      const account = readOrangeCloudAccount();
      if (account.accountKey === view.accountKey && account.sessionId === view.sessionId) setDirectory(view);
    });
  }, [online, collections]);
  const [loaded, setLoaded] = useState(false);
  const [activity, setActivity] = useState<"open" | "save" | null>("open");
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const mounted = useRef(false);
  const activeRequest = useRef(false);
  const retry = useRef<() => void>(() => undefined);
  const retryButton = useRef<HTMLButtonElement>(null);
  const run = useCallback<Action>((work, finish, kind, retryWork) => {
    if (activeRequest.current) return;
    const execute = (method: () => Promise<void>) => {
      const generation = ++sequence.current;
      activeRequest.current = true;
      setActivity(kind);
      setError(null);
      void method().then(() => {
        if (!mounted.current || sequence.current !== generation) return;
        activeRequest.current = false;
        finish();
        if (sequence.current === generation) setActivity(null);
      }).catch(cause => {
        if (!mounted.current || sequence.current !== generation) return;
        activeRequest.current = false;
        const message = cause instanceof Error ? cause.message : String(cause);
        setError(message);
        setActivity(null);
        reportOrangeCloudError(message);
        retry.current = () => execute(retryWork ?? work);
      });
    };
    execute(work);
  }, []);
  useEffect(() => {
    let opening = true;
    mounted.current = true;
    queueMicrotask(() => {
      if (opening) run(async () => {
        if (!online || collections !== moduleCollections) return refreshOrangeBusiness(collections);
        const view = await readOrangeBusinessDirectory();
        if (!view) throw new Error("酸橙云同步已停用。");
        const activeId = host.internalState.workbench.toolbox.moduleBalancing.activeCanvasId;
        const canvases = Object.values(view.assets).filter(asset => asset.collection === "module-canvases" && asset.deletedAt === null);
        const id = canvases.find(asset => asset.assetId === activeId)?.assetId ?? canvases[0]?.assetId;
        const latest = id ? await refreshOrangeModuleCanvas(id, view) : view;
        setDirectory(latest);
        setCanvasId(id ?? null);
      }, () => setLoaded(true), "open");
    });
    return () => { opening = false; mounted.current = false; activeRequest.current = false; };
  }, [run, collections, host, online]);
  useEffect(() => {
    const button = retryButton.current;
    if (error !== null && button && button.ownerDocument.activeElement === button.ownerDocument.body) {
      button.focus({ preventScroll: true });
    }
  }, [error]);
  const waiting = activity !== null || saving || !loaded || error !== null;
  return <Actions.Provider value={{ run: online ? run : runPanelAction, waiting }}>
    {waiting && <section aria-live="polite" className={cm(styles, "sync-initial-sync-feature-gate")} role={error ? "alert" : "status"}>
      {error ? <>
        <p>{error}</p>
        <button ref={retryButton} type="button" onClick={() => retry.current()}>{t("syncInitialSync.retry")}</button>
        {loaded && <button type="button" onClick={() => setError(null)}>{t("action.close")}</button>}
      </> : <>
        <WorkbenchIcon kind="save-progress" className={cm(styles, "sync-initial-sync-gate-spinner")} />
        <p>{t(activity === "save" || saving ? "syncSave.saving" : "workbench.history.loading")}</p>
      </>}
    </section>}
    {loaded && <ModuleDirectory.Provider value={{view: directory, canvasId, refresh: refreshDirectory, openCanvas}}><div style={{ display: waiting ? "none" : "contents" }} inert={waiting}>{children}</div></ModuleDirectory.Provider>}
  </Actions.Provider>;
}
