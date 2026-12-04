// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";
import { WorkbenchSettingsDialogController } from "@/app/shell/state/settings-dialog-state";
import {
  activateSyncProvider, createWebDavSyncTargetKey, readSelectedSyncProvider, requestSyncProvider,
} from "@/shared/storage/sync-provider-activation";
import { createSyncHost } from "@/sync";
import { writeSyncConnectionSettings } from "@/sync/storage/sync-connection-settings";
import { createAppTestWorkspace } from "@/tests/helpers/app-test-workspace";
import { createFakeIndexedDbFactory } from "@/tests/shared/fake-indexed-db";

const remoteRequest = vi.hoisted(() => vi.fn(async (method: string, path: string) => {
  throw new Error(`测试 WebDAV 请求失败 ${method} ${path}`);
}));

vi.mock("webdav", () => ({
  createClient: () => ({
    stat: (path: string) => remoteRequest("PROPFIND", path),
    exists: (path: string) => remoteRequest("PROPFIND", path),
    getDirectoryContents: (path: string) => remoteRequest("PROPFIND", path),
    getFileContents: (path: string) => remoteRequest("GET", path),
  }),
}));

vi.mock("@/sync/clients/webdav/webdav-worker-client", async () => {
  // jsdom 没有 Dedicated Worker，直接使用 Worker 内部相同的协议客户端。
  const { createWebDavStorageClient } = await import("@/sync/clients/webdav/webdav-client");
  return { createWebDavWorkerStorageClient: createWebDavStorageClient };
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("关闭实验总开关后，已激活的 WebDAV 不再发起同步请求", async () => {
  vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
  const { workspace, app } = createAppTestWorkspace();
  const controller = new WorkbenchSettingsDialogController({ externalBindings: {
    "sync-provider": {
      readValue: readSelectedSyncProvider,
      writeValue: (value) => {
        requestSyncProvider(value === "webdav" || value === "cloudflare" ? value : "none");
        workspace.sync?.actions.updateSettings({});
      },
    },
  } });
  controller.updateSwitchValue("other-experimental-features", true);
  const settings = await writeSyncConnectionSettings({
    enabled: true, url: "https://dav.example.test/", username: "", password: "", maxConcurrentRequests: 1,
  });
  expect(activateSyncProvider("webdav", createWebDavSyncTargetKey(settings))).toBe(true);

  const sync = await createSyncHost(workspace, {});
  try {
    await vi.waitFor(() => {
      expect(remoteRequest).toHaveBeenCalled();
      expect(sync.state.status.phase).toBe("error");
    });
    const requestsBefore = remoteRequest.mock.calls.length;
    controller.updateSwitchValue("other-experimental-features", false);
    expect(readSelectedSyncProvider()).toBe("none");
    await sync.actions.syncNow();
    expect(remoteRequest.mock.calls.slice(requestsBefore)).toEqual([]);
    await vi.waitFor(() => expect(sync.state.settings.enabled).toBe(false));
    controller.updateSwitchValue("other-experimental-features", true);
    await sync.actions.syncNow();
    expect(remoteRequest.mock.calls.slice(requestsBefore)).toEqual([]);
  } finally {
    sync.dispose();
    app.dispose();
  }
});
