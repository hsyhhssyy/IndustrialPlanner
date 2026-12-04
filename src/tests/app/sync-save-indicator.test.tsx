// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SyncSaveIndicator } from "@/app/shell/layout/sync-save-indicator";
import { refreshOrangeCloudAccount, setOrangeCloudSyncEnabled } from "@/shared/storage/orange-cloud-account";
import { EXPERIMENT_SETTINGS_KEY, ORANGE_CLOUD_MODE_KEY } from "@/shared/storage/orange-cloud-settings";
import { SyncStateImpl } from "@/sync/sync-state-impl";
import type { SyncServiceStatus } from "@/sync";

describe("SyncSaveIndicator", () => {
  let container: HTMLDivElement;
  let root: Root;
  let controller: SyncStateImpl;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    controller = new SyncStateImpl();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    localStorage.clear();
    refreshOrangeCloudAccount();
    vi.unstubAllGlobals();
  });

  it("uses the existing save and loader assets while a save is pending", () => {
    act(() => {
      controller.setSettings({
        enabled: true,
        url: "https://example.com",
        username: "",
        password: "",
        maxConcurrentRequests: 4,
      });
      controller.setStatus(createStatus({
        saveState: "pending",
        pendingLocalChangeCount: 2,
      }));
      root.render(<SyncSaveIndicator syncState={controller} translate={(key) => key} />);
    });

    const indicator = container.querySelector("[data-sync-save-state='pending']");
    expect(indicator?.getAttribute("role")).toBe("status");
    expect(indicator?.querySelector("[data-workbench-icon='save-blueprint']")).not.toBeNull();
    expect(indicator?.querySelector("[data-workbench-icon='save-progress']")).not.toBeNull();
  });

  it("keeps the failure asset visible until success or WebDAV is disabled", () => {
    act(() => {
      controller.setSettings({
        enabled: true,
        url: "https://example.com",
        username: "",
        password: "",
        maxConcurrentRequests: 4,
      });
      controller.setStatus(createStatus({
        phase: "error",
        saveState: "error",
        pendingLocalChangeCount: 1,
        saveError: "server unavailable",
        lastError: "server unavailable",
      }));
      root.render(<SyncSaveIndicator syncState={controller} translate={(key) => key} />);
    });

    expect(container.querySelector("[role='alert'] [data-workbench-icon='save-failed']")).not.toBeNull();

    act(() => {
      controller.setSettings({
        ...controller.settings,
        enabled: false,
      });
    });
    expect(container.querySelector("[data-sync-save-state]")).toBeNull();

    act(() => {
      controller.setSettings({
        ...controller.settings,
        enabled: true,
      });
      controller.setStatus(createStatus());
    });
    expect(container.querySelector("[data-sync-save-state]")).toBeNull();
  });

  it("shows the failure asset for an initial network error without local changes", () => {
    act(() => {
      controller.setSettings({
        enabled: true,
        url: "https://example.com",
        username: "",
        password: "",
        maxConcurrentRequests: 4,
      });
      controller.setStatus(createStatus({
        phase: "error",
        saveState: "idle",
        pendingLocalChangeCount: 0,
        lastError: "network timeout",
      }));
      root.render(
        <SyncSaveIndicator
          syncState={controller}
          translate={(key) => key}
        />,
      );
    });

    const indicator = container.querySelector(
      "[data-sync-save-state='error']",
    );
    expect(indicator?.getAttribute("aria-label"))
      .toBe("syncSave.syncFailed");
    expect(indicator?.querySelector("[data-workbench-icon='save-failed']"))
      .not.toBeNull();
  });

  describe("酸橙云", () => {
    beforeEach(() => {
      vi.stubGlobal("location", new URL("https://endfield.hsyhhssyy.net/"));
      localStorage.setItem(EXPERIMENT_SETTINGS_KEY, JSON.stringify({
        values: { "other-experimental-features": true },
      }));
      localStorage.setItem(ORANGE_CLOUD_MODE_KEY, "true");
    });

    it("同页登录后显示待上传、上传中与已确认状态", () => {
      act(() => {
        controller.setStatus(createStatus({ saveState: "pending", pendingLocalChangeCount: 1 }));
        root.render(<SyncSaveIndicator syncState={controller} translate={(key) => key} />);
      });
      expect(container.querySelector("[data-sync-save-state]")).toBeNull();

      act(() => logInToOrangeCloud());
      expect(container.querySelector("[data-sync-save-state='pending']")?.getAttribute("aria-label"))
        .toBe("syncSave.pending");

      act(() => controller.setStatus(createStatus({ phase: "uploading", saveState: "saving" })));
      expect(container.querySelector("[data-sync-save-state='saving']")?.getAttribute("aria-label"))
        .toBe("syncSave.saving");

      act(() => controller.setStatus(createStatus({ lastUploadAt: "2026-12-04T12:00:00.000Z" })));
      expect(container.querySelector("[data-sync-save-state='confirmed']")?.getAttribute("aria-label"))
        .toBe("syncSave.confirmed");
    });

    it("同一账号停用同步时隐藏图标，重新启用时恢复响应", () => {
      logInToOrangeCloud();
      act(() => {
        controller.setStatus(createStatus({ saveState: "pending", pendingLocalChangeCount: 1 }));
        root.render(<SyncSaveIndicator syncState={controller} translate={(key) => key} />);
      });
      expect(container.querySelector("[data-sync-save-state='pending']")).not.toBeNull();

      act(() => setOrangeCloudSyncEnabled(false));
      expect(container.querySelector("[data-sync-save-state]")).toBeNull();

      act(() => setOrangeCloudSyncEnabled(true));
      expect(container.querySelector("[data-sync-save-state='pending']")).not.toBeNull();
    });
  });
});

function logInToOrangeCloud(): void {
  localStorage.setItem("v3-yituliu-session", JSON.stringify({
    id: "test-session",
    uid: "test-user",
    name: "Test user",
    accessToken: "fixture",
    refreshToken: null,
    expiresAt: Date.now() + 600_000,
  }));
  refreshOrangeCloudAccount();
}

function createStatus(
  overrides: Partial<SyncServiceStatus> = {},
): SyncServiceStatus {
  return {
    phase: "idle",
    saveState: "idle",
    initialSyncStage: "ready",
    hasCompletedInitialFeatureSync: true,
    currentRunReason: null,
    activeRequestCount: 0,
    queuedRequestCount: 0,
    tasks: [],
    pendingLocalChangeCount: 0,
    saveError: null,
    lastUploadAt: null,
    canvasLocked: false,
    lastDownloadAt: null,
    lastError: null,
    lastUpdateCheckAt: null,
    lastResults: [],
    ...overrides,
  };
}
