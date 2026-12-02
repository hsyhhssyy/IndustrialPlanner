import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearLocalPlannerState,
  createDefaultPlannerSessionState,
  loadPlannerState,
  normalizePlannerPersistedState,
  normalizePlannerSessionState,
  savePlannerState,
  type PlannerPersistedState,
} from "@/shared/storage/planner-storage";
import * as orangeBusiness from "@/shared/storage/orange-cloud-business-access";
import { saveToIndexedDbWithVersion } from "@/shared/storage/migration";
import type { IndexedDbStorageLocation } from "@/shared/storage/browser-storage";
import {
  createProductionPlanningDemandSignature,
  hookPlannerIndexedDbPersistence,
} from "@/app/shell/production-planning/production-planning-persist";
import { ProductionPlanningInputStore } from "@/app/shell/production-planning/production-planning-state";
import { createFakeIndexedDbFactory } from "@/tests/shared/fake-indexed-db";

const PLANNER_STORE_LOCATION: IndexedDbStorageLocation = {
  databaseName: "v3-industrial-planner",
  storeName: "planner-state",
  key: "v3",
};

function createPlannerState(patch: Partial<PlannerPersistedState> = {}): PlannerPersistedState {
  return {
    targets: [{ id: "target-1", itemId: "item_iron_plate", perMinute: 60 }],
    supplies: [],
    displayMode: "item",
    viewMode: "tree",
    useModules: false,
    recipeChoices: {},
    recipeChoicesDemandSignature: null,
    sourceConfig: {
      waterPolicy: "use-byproduct",
      acidPolicy: "use-byproduct",
      sewagePolicy: "external-supply",
      waterPurifierPolicy: "disabled",
      includeDeviceMinimumConsumption: "fractional",
    },
    session: createDefaultPlannerSessionState(),
    ...patch,
  };
}

describe("production planning persistence", () => {
  beforeEach(() => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("前台保存等待远端，采用远端的冲突结果不会被原本地请求覆盖", async () => {
    const localDraft = createPlannerState();
    const serverCopy = createPlannerState({ viewMode: "flow" });
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    const access = vi.spyOn(orangeBusiness, "saveOrangeBusiness").mockImplementation(async edits => {
      expect(edits).toEqual([{ collection: "production-planning", assetId: "single", value: localDraft }]);
      await wait;
      await savePlannerState(serverCopy, { origin: "remote-sync" });
      return true;
    });
    try {
      const pending = savePlannerState(localDraft);
      expect(await loadPlannerState()).toBeNull();
      release();
      await pending;
      expect(await loadPlannerState()).toEqual(serverCopy);
      expect(access).toHaveBeenCalledTimes(1);
    } finally { release(); access.mockRestore(); }
  });

  it("运行中的规划跟随确认副本和墓碑更新，打开和应用远端内容不会触发上传", async () => {
    const access = vi.spyOn(orangeBusiness, "saveOrangeBusiness");
    const store = new ProductionPlanningInputStore();
    const stop = hookPlannerIndexedDbPersistence(store);
    try {
      await vi.waitFor(() => expect(store.hydrated).toBe(true));
      const changed = createPlannerState({ viewMode: "process" });
      await savePlannerState(changed, { origin: "remote-sync" });
      await vi.waitFor(() => expect(store.viewMode).toBe("process"));
      await clearLocalPlannerState();
      await vi.waitFor(() => expect(store.targets).toHaveLength(0));
      expect(await loadPlannerState()).toBeNull();
      expect(access).not.toHaveBeenCalled();
    } finally { stop(); access.mockRestore(); }
  });

  it("persists and reloads planner session state", async () => {
    const state = createPlannerState({
      viewMode: "flow",
      sourceConfig: {
        waterPolicy: "use-byproduct",
        acidPolicy: "use-byproduct",
        sewagePolicy: "external-supply",
        waterPurifierPolicy: "use-when-available",
        includeDeviceMinimumConsumption: "fractional",
      },
      session: {
        activeScreen: "result",
        flowViewport: { x: 120, y: -64, scale: 1.75 },
        treeScrollTop: 360,
        processExpandedItems: [],
        processViewport: { x: 22, y: 22, scale: 1 },
      },
    });

    await savePlannerState(state);

    await expect(loadPlannerState()).resolves.toEqual(state);
  });

  it("persists infinite external supply rows", async () => {
    const state = createPlannerState({
      supplies: [{ id: "supply-1", itemId: "item_iron_nugget", perMinute: 60, isInfinite: true }],
    });

    await savePlannerState(state);

    await expect(loadPlannerState()).resolves.toEqual(state);
  });

  it("persists an explicitly disabled minimum device consumption option", async () => {
    const state = createPlannerState();
    state.sourceConfig.includeDeviceMinimumConsumption = "none";

    await savePlannerState(state);

    await expect(loadPlannerState()).resolves.toEqual(state);
  });

  it("persists module solving and a namespaced module candidate choice", async () => {
    const state = createPlannerState({
      useModules: true,
      recipeChoices: {
        item_iron_plate: "module:custom:test-iron-module",
      },
    });

    await savePlannerState(state);

    await expect(loadPlannerState()).resolves.toEqual(state);
  });

  it("adds default session state when migrating legacy planner data", async () => {
    const legacyState = {
      targets: [{ id: "target-1", itemId: "item_iron_plate", perMinute: 60 }],
      supplies: [],
      displayMode: "device",
      viewMode: "flow",
      recipeChoices: { item_iron_plate: "recipe-1" },
      sourceConfig: {
        waterPolicy: "dump-byproduct",
        acidPolicy: "use-byproduct",
        sewagePolicy: "self-produce",
      },
    };

    await saveToIndexedDbWithVersion(PLANNER_STORE_LOCATION, 1, legacyState);

    const loaded = await loadPlannerState();

    expect(loaded).toEqual({
      ...legacyState,
      useModules: false,
      recipeChoices: { item_iron_plate: "recipe:recipe-1" },
      sourceConfig: {
        ...legacyState.sourceConfig,
        waterPurifierPolicy: "disabled",
        includeDeviceMinimumConsumption: "fractional",
      },
      recipeChoicesDemandSignature: null,
      session: createDefaultPlannerSessionState(),
    });
  });

  it("normalizes invalid session values", () => {
    expect(normalizePlannerSessionState({
      activeScreen: "unknown",
      flowViewport: { x: Number.NaN, y: "bad", scale: -1 },
      treeScrollTop: -20,
    })).toEqual(createDefaultPlannerSessionState());
  });

  it("normalizes legacy persisted state without a session field", () => {
    const normalized = normalizePlannerPersistedState({
      targets: [{ id: "target-1", itemId: "item_iron_plate", perMinute: 60 }],
      supplies: [],
      displayMode: "item",
      viewMode: "tree",
      recipeChoices: {},
      sourceConfig: {
        waterPolicy: "use-byproduct",
        acidPolicy: "use-byproduct",
        sewagePolicy: "external-supply",
      },
    });

    expect(normalized?.session).toEqual(createDefaultPlannerSessionState());
    expect(normalized?.recipeChoicesDemandSignature).toBeNull();
    expect(normalized?.sourceConfig.waterPurifierPolicy).toBe("disabled");
    expect(normalized?.sourceConfig.includeDeviceMinimumConsumption).toBe("fractional");
  });

  it("creates stable demand signatures without row ids", () => {
    const sourceConfig = {
      waterPolicy: "use-byproduct" as const,
      acidPolicy: "use-byproduct" as const,
      sewagePolicy: "external-supply" as const,
      waterPurifierPolicy: "disabled" as const,
      includeDeviceMinimumConsumption: "fractional" as const,
    };

    expect(createProductionPlanningDemandSignature({
      targets: [
        { id: "target-a", itemId: "item_carbon_mtl", perMinute: 60 },
      ],
      supplies: [
        { id: "supply-a", itemId: "item_iron_nugget", perMinute: 30, isInfinite: true },
      ],
      useModules: false,
      sourceConfig,
    })).toBe(createProductionPlanningDemandSignature({
      targets: [
        { id: "target-b", itemId: "item_carbon_mtl", perMinute: 60 },
      ],
      supplies: [
        { id: "supply-b", itemId: "item_iron_nugget", perMinute: 30, isInfinite: true },
      ],
      useModules: false,
      sourceConfig,
    }));

    expect(createProductionPlanningDemandSignature({
      targets: [
        { id: "target-a", itemId: "item_carbon_mtl", perMinute: 60 },
      ],
      supplies: [],
      useModules: false,
      sourceConfig,
    })).not.toBe(createProductionPlanningDemandSignature({
      targets: [
        { id: "target-a", itemId: "item_carbon_mtl", perMinute: 60 },
      ],
      supplies: [],
      useModules: true,
      sourceConfig,
    }));
  });

  it("restores persisted recipe choices even when demand signature changed", async () => {
    const state = createPlannerState({
      targets: [{ id: "target-old", itemId: "item_iron_plate", perMinute: 60 }],
      recipeChoices: {
        item_iron_plate: "r_assembler_iron_plate_2",
      },
      recipeChoicesDemandSignature: "stale-signature",
    });
    await savePlannerState(state);

    const store = new ProductionPlanningInputStore();
    const dispose = hookPlannerIndexedDbPersistence(store);

    await vi.waitFor(() => {
      expect(store.hydrated).toBe(true);
    });

    expect(store.recipeChoices).toEqual({
      item_iron_plate: "recipe:r_assembler_iron_plate_2",
    });

    dispose();
  });

  it("历史存档已经没有目标时不恢复孤立的配方偏好", async () => {
    await savePlannerState(createPlannerState({ targets: [], recipeChoices: { item_iron_plate: "recipe:r_assembler_iron_plate_2" } }));
    const store = new ProductionPlanningInputStore();
    const dispose = hookPlannerIndexedDbPersistence(store);
    try {
      await vi.waitFor(() => expect(store.hydrated).toBe(true));
      expect(store.recipeChoices).toEqual({});
    } finally { dispose(); }
  });
});
