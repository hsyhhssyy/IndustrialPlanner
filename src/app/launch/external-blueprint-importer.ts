import { reaction, when } from "mobx";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { LaunchHandleUrlContext } from "@/shared/launch";
import { loadRemoteBlueprintForImport } from "../blueprint";
import type { AppHost } from "../host";

export interface ExternalBlueprintImportDialogHost {
  readonly saveBlueprintDialog: Pick<
    AppHost["saveBlueprintDialog"],
    "dialogState" | "openImported"
  > & {
    readonly source?: AppHost["saveBlueprintDialog"]["source"];
  };
}

export type ExternalBlueprintImportStatus =
  | { readonly state: "idle" }
  | {
    readonly state: "loading";
    readonly url: string;
    readonly pendingCount: number;
  }
  | {
    readonly state: "error";
    readonly message: string;
    readonly code: string | null;
    readonly url: string;
  };

export interface CreateExternalBlueprintImporterOptions {
  readonly appHost: ExternalBlueprintImportDialogHost;
  readonly registry: RegistryContract;
  readonly onStatusChange?: (status: ExternalBlueprintImportStatus) => void;
  readonly timeoutMs?: number;
  readonly pageHref?: string;
  readonly getBaseTitle?: () => string;
  readonly getPendingTitlePrefix?: () => string;
  readonly setDocumentTitle?: (title: string) => void;
}

export interface ExternalBlueprintImporter {
  handleUrl(url: string, context?: LaunchHandleUrlContext): Promise<void>;
  cancelCurrent(): void;
  dismissError(): void;
  syncDocumentTitle(): void;
  getStatus(): ExternalBlueprintImportStatus;
  dispose(): void;
}

interface QueuedImportTask {
  readonly url: string;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

function createImportAbortError(message = "External blueprint import cancelled."): DOMException {
  return new DOMException(message, "AbortError");
}

function extractErrorCode(error: unknown): string | null {
  if (
    error !== null
    && typeof error === "object"
    && "code" in error
    && typeof error.code === "string"
  ) {
    return error.code;
  }
  return null;
}

function waitForSaveDialogClosed(
  isClosed: () => boolean,
  signal: AbortSignal,
  onRegisterCancel: (cancel: () => void) => void,
): Promise<void> {
  if (isClosed()) {
    return Promise.resolve();
  }
  signal.throwIfAborted();

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let whenPromise: (Promise<void> & { cancel(): void }) | null = null;

    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      onRegisterCancel(() => {});
    };

    const onAbort = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      whenPromise?.cancel();
      reject(signal.reason instanceof Error ? signal.reason : createImportAbortError());
    };

    signal.addEventListener("abort", onAbort, { once: true });
    onRegisterCancel(() => {
      if (!settled) {
        onAbort();
      }
    });

    whenPromise = when(isClosed);
    whenPromise.then(
      () => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve();
      },
      (error: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

const DEFAULT_DOCUMENT_BASE_TITLE = "终末地工业系统仿真器";
const DEFAULT_PENDING_BLUEPRINT_TITLE_PREFIX = "🔔 待保存蓝图";

function defaultSetDocumentTitle(title: string): void {
  if (typeof document !== "undefined") {
    document.title = title;
  }
}

/**
 * 创建外部蓝图 URL 串行导入器：
 * - 以 FIFO 串行队列依次拉取、解析、校验远程蓝图；
 * - 若当前已有未关闭的保存对话框，使用 MobX when() 等待其关闭后再弹出下一个，绝不覆盖用户未提交内容；
 * - 弹出 SaveBlueprintDialog 后立即同步更新 document.title 并 resolve（触发 URL_HANDLED），不等待用户点击保存或取消；
 * - 通过 MobX reaction() 监听外部导入保存对话框生命周期，关闭后立即恢复正常标题；
 * - 对接非阻塞加载中/可关闭错误状态回调。
 */
export function createExternalBlueprintImporter(
  options: CreateExternalBlueprintImporterOptions,
): ExternalBlueprintImporter {
  const { appHost, registry, onStatusChange, timeoutMs, pageHref } = options;
  const resolveBaseTitle = () => {
    const title = options.getBaseTitle?.().trim();
    return title !== undefined && title.length > 0 ? title : DEFAULT_DOCUMENT_BASE_TITLE;
  };
  const resolvePendingTitlePrefix = () => {
    const prefix = options.getPendingTitlePrefix?.().trim();
    return prefix !== undefined && prefix.length > 0
      ? prefix
      : DEFAULT_PENDING_BLUEPRINT_TITLE_PREFIX;
  };
  const applyDocumentTitle = options.setDocumentTitle ?? defaultSetDocumentTitle;

  const queue: QueuedImportTask[] = [];
  let status: ExternalBlueprintImportStatus = { state: "idle" };
  let isProcessing = false;
  let disposed = false;
  let isExternalDialogOpen = false;
  let currentTaskUrl: string | null = null;
  let currentAbort: AbortController | null = null;
  let currentWaitCancel: (() => void) | null = null;

  const syncDocumentTitle = () => {
    const baseTitle = resolveBaseTitle();
    if (disposed) {
      applyDocumentTitle(baseTitle);
      return;
    }

    const isDialogVisible = appHost.saveBlueprintDialog.dialogState.visible;
    const dialogSource = appHost.saveBlueprintDialog.source;
    const isExternalPendingActive = isExternalDialogOpen
      && isDialogVisible
      && (dialogSource === undefined || dialogSource === "import");

    if (!isExternalPendingActive) {
      isExternalDialogOpen = false;
      applyDocumentTitle(baseTitle);
      return;
    }

    const pendingPrefix = resolvePendingTitlePrefix();
    applyDocumentTitle(`${pendingPrefix} - ${baseTitle}`);
  };

  const disposeTitleReaction = reaction(
    () => ({
      visible: appHost.saveBlueprintDialog.dialogState.visible,
      source: appHost.saveBlueprintDialog.source,
    }),
    ({ visible, source }) => {
      if (!isExternalDialogOpen) {
        return;
      }
      if (!visible || (source !== undefined && source !== "import")) {
        isExternalDialogOpen = false;
        syncDocumentTitle();
      }
    },
  );

  syncDocumentTitle();

  const setStatus = (nextStatus: ExternalBlueprintImportStatus) => {
    status = nextStatus;
    if (!disposed) {
      onStatusChange?.(status);
    }
  };

  const processQueue = async () => {
    if (isProcessing || disposed) {
      return;
    }

    isProcessing = true;
    try {
      while (!disposed && queue.length > 0) {
        const task = queue.shift()!;
        const abortController = new AbortController();
        currentTaskUrl = task.url;
        currentAbort = abortController;
        setStatus({
          state: "loading",
          url: task.url,
          pendingCount: queue.length,
        });

        try {
          const blueprint = await loadRemoteBlueprintForImport(task.url, registry, {
            signal: abortController.signal,
            timeoutMs,
            pageHref,
          });

          if (disposed || abortController.signal.aborted) {
            throw abortController.signal.reason ?? createImportAbortError();
          }

          if (appHost.saveBlueprintDialog.dialogState.visible) {
            await waitForSaveDialogClosed(
              () => !appHost.saveBlueprintDialog.dialogState.visible,
              abortController.signal,
              (cancel) => {
                currentWaitCancel = cancel;
              },
            );
          }

          if (disposed || abortController.signal.aborted) {
            throw abortController.signal.reason ?? createImportAbortError();
          }

          isExternalDialogOpen = true;
          appHost.saveBlueprintDialog.openImported(blueprint, null);
          syncDocumentTitle();
          task.resolve();

          if (!disposed && queue.length === 0) {
            setStatus({ state: "idle" });
          }
        } catch (error) {
          currentWaitCancel = null;
          if (disposed || abortController.signal.aborted) {
            if (!disposed && queue.length === 0) {
              setStatus({ state: "idle" });
            }
            task.reject(error);
          } else {
            const message = error instanceof Error && error.message.trim().length > 0
              ? error.message
              : "外部蓝图导入失败。";
            setStatus({
              state: "error",
              message,
              code: extractErrorCode(error),
              url: task.url,
            });
            task.reject(error);
          }
        } finally {
          currentWaitCancel = null;
          if (currentAbort === abortController) {
            currentAbort = null;
          }
          currentTaskUrl = null;
        }
      }
    } finally {
      isProcessing = false;
      if (!disposed && queue.length === 0 && status.state === "loading") {
        setStatus({ state: "idle" });
      }
    }
  };

  return {
    handleUrl(url: string, _context?: LaunchHandleUrlContext): Promise<void> {
      if (disposed) {
        return Promise.reject(createImportAbortError("External blueprint importer has been disposed."));
      }

      return new Promise<void>((resolve, reject) => {
        queue.push({ url, resolve, reject });
        if (isProcessing && currentTaskUrl !== null && status.state === "loading") {
          setStatus({
            state: "loading",
            url: currentTaskUrl,
            pendingCount: queue.length,
          });
        }
        void processQueue();
      });
    },

    cancelCurrent(): void {
      if (disposed || currentAbort === null) {
        return;
      }
      const abortError = createImportAbortError("已取消导入外部蓝图。");
      currentAbort.abort(abortError);
      currentWaitCancel?.();
    },

    dismissError(): void {
      if (disposed || status.state !== "error") {
        return;
      }
      setStatus({ state: "idle" });
    },

    syncDocumentTitle(): void {
      syncDocumentTitle();
    },

    getStatus(): ExternalBlueprintImportStatus {
      return status;
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      isExternalDialogOpen = false;
      disposeTitleReaction();
      const disposeError = createImportAbortError("External blueprint importer has been disposed.");
      currentAbort?.abort(disposeError);
      currentWaitCancel?.();
      currentAbort = null;
      currentWaitCancel = null;
      currentTaskUrl = null;
      while (queue.length > 0) {
        queue.shift()?.reject(disposeError);
      }
      status = { state: "idle" };
      applyDocumentTitle(resolveBaseTitle());
    },
  };
}
