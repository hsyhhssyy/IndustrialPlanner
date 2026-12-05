// @vitest-environment jsdom

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WarehouseStatsDialog } from "@/app/shell/dialogs/warehouse-stats-dialog";
import { LEGACY_REGIONAL_SETTINGS_LOCATION } from "@/shared/legacy-regional-dark-pipe";
import { saveToIndexedDb } from "@/shared/storage/browser-storage";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createAppTestWorkspace, createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { mountTestComponent } from "@/tests/helpers/react-test-dom";
import { createFakeIndexedDbFactory } from "@/tests/shared/fake-indexed-db";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";

const WULING = "武陵";
const VALLEY = "四号谷地";
const FINITE_ITEM = "item_originium_ore";
const INFINITE_ITEM = "item_copper_ore";

describe("地区仓库上限的应用层行为", () => {
  beforeEach(() => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("旧地区资产默认关闭上限，区域开关随地区资产持久化并可重新加载", async () => {
    await saveToIndexedDb(LEGACY_REGIONAL_SETTINGS_LOCATION, {
      _v: 1,
      data: {
        schemaVersion: 1,
        multiBaseEnabled: false,
        regions: {
          [WULING]: {
            resources: [{ itemId: FINITE_ITEM, mode: "rate", perMinute: 60 }],
          },
        },
      },
    });
    const { app } = createAppTestWorkspace();
    try {
      await app.regionalSettings.hydrate();
      expect(app.regionalSettings.multiBaseEnabled).toBe(false);
      expect(app.state.settings.warehouseCapacityEnabledByRegion).toEqual({});
      expect(app.regionalSettings.getRegionResources(WULING)).toEqual([
        { itemId: FINITE_ITEM, mode: "rate", perMinute: 60 },
      ]);

      app.regionalSettings.setWarehouseCapacityEnabled(WULING, true);
      app.regionalSettings.setWarehouseCapacityEnabled(VALLEY, true);
      app.regionalSettings.setWarehouseCapacityEnabled(WULING, false);
      const expected = { [WULING]: false, [VALLEY]: true };
      expect(app.state.settings.warehouseCapacityEnabledByRegion).toEqual(expected);
      await vi.waitFor(async () => {
        expect(await app.regionalSettings.createSyncSource().listLocal()).toEqual([
          expect.objectContaining({ value: expect.objectContaining({ warehouseCapacityEnabledByRegion: expected }) }),
        ]);
      });

      const { app: reloaded } = createAppTestWorkspace();
      try {
        await reloaded.regionalSettings.hydrate();
        expect(reloaded.state.settings.warehouseCapacityEnabledByRegion).toEqual(expected);
        expect(reloaded.regionalSettings.getRegionResources(WULING)).toEqual([
          { itemId: FINITE_ITEM, mode: "rate", perMinute: 60 },
        ]);
      } finally {
        reloaded.dispose();
      }
    } finally {
      app.dispose();
    }
  });

  it("仓库详情只给已运行且启用上限的有限行提供操作，每次点击提交一次", async () => {
    const { app, workspace } = createAppTestWorkspace();
    const blueprint = loadBlueprintFromFile(
      "src/tests/fixtures/blueprints/simulation/regional-resource-supply/scene-01-regional-resource-single-7396c6c1.schema7.json",
    );
    const editor = createEditorTestHost(workspace, {
      initialDocument: createWorldDocumentFromBlueprint(blueprint),
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
      getRegionalResourceSettings: (tag) => app.regionalSettings.getRegionResources(tag),
    });
    let mounted: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    try {
      app.regionalSettings.setRegionResources(WULING, [
        { itemId: FINITE_ITEM, mode: "rate", perMinute: 60 },
        { itemId: INFINITE_ITEM, mode: "infinite", perMinute: 60 },
      ]);
      app.regionalSettings.setWarehouseCapacityEnabled(WULING, true);
      await host.actions.start();
      const tick = host.queries.getDocumentRuntimeStatus()!.standardTickRate * 10 + 1;
      expect((await host.internalActions.syncToTick(tick)).status).toBe("ready");
      expect(host.queries.getWarehouseStats()?.items[FINITE_ITEM]?.warehouseCount).toBe(10);
      expect(host.queries.getWarehouseStats()?.items[INFINITE_ITEM]?.infinite).toBe(true);
      app.internalActions.openDialog("warehouse-stats");
      mounted = await mountTestComponent(createElement(WarehouseStatsDialog, { appHost: app }));
      const { container } = mounted;
      const fillLabel = app.actions.translate("warehouseStats.fillStock");
      const clearLabel = app.actions.translate("warehouseStats.clearStock");
      const actions = (title: string) => [...container.querySelectorAll<HTMLButtonElement>("button")]
        .filter((button) => button.title === title);
      const warehouseAction = vi.spyOn(host.actions, "setWarehouseItemStock");

      expect(container.textContent).toContain("∞");
      expect(actions(fillLabel)).toHaveLength(1);
      expect(actions(clearLabel)).toHaveLength(1);
      await act(async () => { actions(fillLabel)[0]!.click(); });
      await vi.waitFor(() => expect(host.queries.getWarehouseStats()?.items[FINITE_ITEM]?.warehouseCount).toBe(90_000));
      await act(async () => { actions(clearLabel)[0]!.click(); });
      await vi.waitFor(() => expect(host.queries.getWarehouseStats()?.items[FINITE_ITEM]?.warehouseCount ?? 0).toBe(0));
      expect(warehouseAction.mock.calls).toEqual([[FINITE_ITEM, "full"], [FINITE_ITEM, "empty"]]);

      await act(async () => { app.regionalSettings.setWarehouseCapacityEnabled(WULING, false); });
      expect(container.textContent).toContain("∞");
      expect(actions(fillLabel)).toHaveLength(0);
      expect(actions(clearLabel)).toHaveLength(0);

      await act(async () => {
        app.regionalSettings.setWarehouseCapacityEnabled(WULING, true);
        host.actions.stop();
      });
      expect(actions(fillLabel)).toHaveLength(0);
      expect(actions(clearLabel)).toHaveLength(0);
    } finally {
      await mounted?.unmount();
      host.dispose();
      editor.dispose();
      app.dispose();
    }
  });
});
