import { describe, expect, it, vi } from "vitest";
import {
  analyzeEmbedSupply, createBlueprintEmbedSupplySession, createEmbedWorldDocument, getEmbedSupplyKey,
  parseBlueprintEmbedOptions, prepareEmbedSupply,
} from "@/app/embed";
import { FluidDomain } from "@/domain/shared/item-domain-flags";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { SimulationEngineKind } from "@/domain/simulation/types/simulation-types";
import { createRegistryContract, snapshotRegistry } from "@/registry";
import { applySimulationScene } from "@/shared/simulation-scene-document";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";

const filename = "src/tests/fixtures/blueprints/collections/app/blueprint-embed-supply/scene-01-runtime.schema7.json";
const crop = "item_plant_moss_1";
const seed = "item_plant_moss_seed_1";
const water = "item_liquid_water";

async function openSession(run: (context: {
  simulation: ReturnType<typeof createSimulationHost>;
  analysis: ReturnType<typeof analyzeEmbedSupply>;
  controller: ReturnType<typeof prepareEmbedSupply>["controller"];
  editor: ReturnType<typeof createEditorTestHost>;
  registry: ReturnType<typeof createRegistryContract>;
  input: ReturnType<ReturnType<typeof prepareEmbedSupply>["controller"]["getSimulationInput"]>;
}) => Promise<void>, restorePlantSelection = false,
  configure?: (blueprint: ReturnType<typeof loadBlueprintFromFile>) => void,
  extendAnalysis?: (analysis: ReturnType<typeof analyzeEmbedSupply>) => ReturnType<typeof analyzeEmbedSupply>,
  registry = createRegistryContract(),
  hostOptions: { engineKind?: SimulationEngineKind; applyExternal?: boolean } = {},
) {
  const blueprint = loadBlueprintFromFile(filename);
  configure?.(blueprint);
  const document = createEmbedWorldDocument(blueprint, registry);
  const detected = analyzeEmbedSupply(document, registry);
  const analysis = extendAnalysis?.(detected) ?? detected;
  const target = analysis.plants.find(value => value.entityId === "target")!;
  const prepared = prepareEmbedSupply(document, registry, analysis,
    restorePlantSelection ? new Map([[getEmbedSupplyKey(target), crop]]) : undefined);
  const workspace: WorkspaceContract = {
    state: createWorkspaceState(), registry, editor: null, app: null, render: null,
    simulation: null, audio: null, sync: null, blueprintPlanner: null,
  };
  const editor = createEditorTestHost(workspace, {
    persistence: "memory", initialDocument: document,
    space: { areas: [{ id: document.baseId,
      bounds: { minX: null, maxX: null, minY: null, maxY: null },
      outerRing: { left: 0, right: 0, top: 0, bottom: 0 },
    }] },
  });
  await editor.internalDocuments.ready();
  const simulation = createSimulationHost(workspace, {
    engineKind: hostOptions.engineKind ?? "factorio-dense", workerMode: "runtime", initialFactorioDenseTickRate: 2,
    prepareSimulationDocument: hostOptions.applyExternal === false ? undefined : prepared.controller.getSimulationInput,
  });
  workspace.simulation = simulation;
  try {
    await simulation.actions.start();
    simulation.actions.pause();
    await run({ simulation, analysis, controller: prepared.controller, editor, registry,
      input: prepared.controller.getSimulationInput(document),
    });
  } finally {
    simulation.dispose();
    editor.dispose();
  }
}

function stock(simulation: ReturnType<typeof createSimulationHost>, entityId: string, itemId: string) {
  return (simulation.queries.getDeviceRuntimeStatus(entityId)?.slotItems ?? [])
    .filter(slot => slot.itemType === itemId).reduce((sum, slot) => sum + slot.count, 0);
}

describe("只读供料经过真实 Dense 拓扑", () => {
  it("无限流体经过原阀门限速，暗管先经过原设备内部运输通道", async () => {
    await openSession(async ({ simulation, analysis, editor, input, registry }) => {
      expect(analysis.fluid).toEqual(expect.arrayContaining([
        expect.objectContaining({ entityId: "valve", automaticItemId: water }),
        expect.objectContaining({ entityId: "dark-outlet", automaticItemId: water }),
      ]));
      const native = editor.document.getSnapshot();
      const added = Object.values(input.entities).filter(entity => !Object.hasOwn(native.entities, entity.id));
      const physicalTarget = analysis.fluid.find(target => target.entityId === "valve")!;
      expect(added).toEqual(expect.arrayContaining([expect.objectContaining({
        definitionId: "cheat_infinite_liquid", position: physicalTarget.sourcePosition,
        config: expect.objectContaining({
          "storageSlotGroups[1].slots[0].initialItemType": water,
          "storageSlotGroups[1].slots[0].initialCount": 0,
          "storageSlotGroups[1].slots[0].ignoreStock": false,
        }),
      })]));
      const outletFeed = input.slotLinks.find(link =>
        link.source.entityId === "dark-outlet" && link.source.storageSlotGroupId === "transport_input");
      expect(outletFeed).toBeDefined();
      const inlet = input.entities[outletFeed!.target.entityId];
      expect(inlet?.definitionId).toBe("udpipe_loader_1");
      expect(outletFeed?.target.storageSlotGroupId).toBe("loader_buffer");
      expect(added.filter(entity => entity.definitionId === "cheat_infinite_liquid"
        && entity.config["storageSlotGroups[1].slots[0].initialItemType"] === water)).toHaveLength(2);
      expect(registry.queries.findEntityDefinition("cheat_infinite_liquid")).not.toBeNull();
      expect(registry.queries.findEntityDefinition("cheat_infinite_gas")).not.toBeNull();
      expect(registry.queries.findEntityDefinition("embed-session-fluid-supply")).toBeNull();
      const originalLinks = new Set(native.slotLinks.map(link => link.id));
      expect(applySimulationScene(native, {
        externalEntities: added, externalSlotLinks: input.slotLinks.filter(link => !originalLinks.has(link.id)),
      })).toEqual(input);
      expect(native.entityOrder).not.toContain("embed-supply:0");
      await expect(simulation.internalActions.syncToTick(18)).resolves.toMatchObject({ status: "ready" });
      expect(stock(simulation, "furnace", water)).toBe(1);
      expect(stock(simulation, "dark-furnace", water)).toBe(1);
      const outlet = simulation.queries.getDeviceRuntimeStatus("dark-outlet");
      expect(outlet?.slotItems.some(slot => slot.storageGroupId === "transport_input" && slot.itemType === water
        && (slot.count > 0 || slot.reserved > 0))).toBe(true);
      expect(outlet?.channelRecipes.transport_1).not.toBeNull();
      expect(outlet?.channelRecipes.transport_2).not.toBeNull();
      await expect(simulation.internalActions.syncToTick(46)).resolves.toMatchObject({ status: "ready" });
      expect(stock(simulation, "furnace", water)).toBe(3);
      expect(stock(simulation, "dark-furnace", water)).toBe(3);
    });
  });

  it.each([true, false])("Factorio 单基地准入后应用通用外接场景（%s）", async applyExternal => {
    await openSession(async ({ simulation, editor, input }) => {
      const source = Object.values(input.entities).find(entity => entity.definitionId === "cheat_infinite_liquid"
        && entity.position.x === 2 && entity.position.y === 1)!;
      expect(source).toBeDefined();
      expect(editor.document.getSnapshot().entities[source.id]).toBeUndefined();
      await expect(simulation.internalActions.syncToTick(46)).resolves.toMatchObject({ status: "ready" });
      if (applyExternal) {
        expect(simulation.queries.getDeviceRuntimeStatus(source.id)).not.toBeNull();
        expect(stock(simulation, "furnace", water)).toBeGreaterThan(0);
      } else {
        expect(simulation.queries.getDeviceRuntimeStatus(source.id)).toBeNull();
        expect(stock(simulation, "furnace", water)).toBe(0);
      }
    }, false, undefined, undefined, undefined, { engineKind: "factorio-dense", applyExternal });
  });

  it("独立运行从同一公开场景接入真实外供，原图保持无外供", async () => {
    const registry = createRegistryContract();
    const blueprint = loadBlueprintFromFile(filename);
    const original = createEmbedWorldDocument(blueprint, registry);
    const assembled = prepareEmbedSupply(original, registry, analyzeEmbedSupply(original, registry));
    const runtime = assembled.controller.getSimulationInput(original);
    const externalEntities = Object.values(runtime.entities).filter(entity => !Object.hasOwn(original.entities, entity.id));
    const externalSlotLinks = runtime.slotLinks.filter(link => !original.slotLinks.some(value => value.id === link.id));
    const workspace: WorkspaceContract = {
      state: createWorkspaceState(), registry, editor: null, app: null, render: null,
      simulation: null, audio: null, sync: null, blueprintPlanner: null,
    };
    const simulation = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime" });
    try {
      const run = (useExternal: boolean) => simulation.actions.runBlueprint({
        blueprint, engine: { kind: "factorio-dense", ticksPerSecond: 2 },
        scene: {
          externalEntities: useExternal ? externalEntities : [],
          externalSlotLinks: useExternal ? externalSlotLinks : [], initialSlots: [], powerMode: "infinite",
        },
        probes: [{ id: "water-in", entityIds: ["furnace", "dark-furnace"], itemId: water, direction: "input" }],
        observationSeconds: 23, warmupSeconds: 0, inventorySampleCount: 2, maxWallTimeMs: 10_000,
        activeActivityIds: [],
      });
      const baseline = await run(false);
      expect(baseline.status).toBe("completed");
      expect(baseline.probes).toEqual([expect.objectContaining({ id: "water-in", amount: 0 })]);
      const supplied = await run(true);
      expect(supplied.status).toBe("completed");
      expect(supplied.probes).toEqual([expect.objectContaining({ id: "water-in", amount: 6 })]);
      expect(blueprint.entityOrder).toEqual(original.entityOrder);
      expect(blueprint.slotLinks).toEqual(original.slotLinks);
      expect(assembled.registry).toBe(registry);
    } finally {
      simulation.dispose();
    }
  });

  it("有选料的仓库取货口不依赖库存，空选和邻机配置保持原状", async () => {
    const depotItem = "item_carbon_mtl";
    const path = "storageSlotGroups[0].slots[0]";
    const ignoreStock = `${path}.ignoreStock`;
    await openSession(async ({ simulation, editor, input }) => {
      expect(input.entities.depot?.config[ignoreStock]).toBe(true);
      expect(input.entities["empty-depot"]?.config[ignoreStock]).not.toBe(true);
      expect(input.entities.target?.config[ignoreStock]).not.toBe(true);
      const original = editor.document.getSnapshot();
      expect(original.entities.depot?.config).toEqual({ [ignoreStock]: false });
      expect(original.slotLinks.map(link => link.id)).toEqual(["selected-depot-cargo", "incoming-depot-proxy"]);
      await expect(simulation.internalActions.syncToTick(12)).resolves.toMatchObject({ status: "ready" });
      expect(stock(simulation, "depot-belt", depotItem)).toBeGreaterThan(0);
      const warehouse = simulation.queries.getWarehouseStats()?.items[depotItem];
      expect(warehouse?.warehouseCount ?? 0).toBe(0);
      expect(warehouse?.infinite ?? false).toBe(false);
      expect(stock(simulation, "empty-depot-belt", depotItem)).toBe(0);
    }, false, blueprint => {
      for (const [id, x, config] of [
        ["depot", 22, { [ignoreStock]: false }],
        ["empty-depot", 27, {}],
      ] as const) {
        blueprint.entities[id] = { id, definitionId: "unloader_1", position: { x, y: 0 }, rotation: 0, config, tags: [] };
        const beltId = id + "-belt";
        blueprint.entities[beltId] = {
          id: beltId, definitionId: "belt_straight_1x1", position: { x: x + 1, y: 1 }, rotation: 90, config: {}, tags: [],
        };
        const busId = id + "-bus";
        blueprint.entities[busId] = {
          id: busId, definitionId: "log_hongs_bus_source", position: { x, y: -4 }, rotation: 0, config: {}, tags: [],
        };
        blueprint.entityOrder.push(id, beltId, busId);
      }
      blueprint.slotLinks.push({
        id: "selected-depot-cargo", linkType: "share-all",
        source: { entityId: "depot", storageSlotGroupId: "unloader_buffer", slotId: "slot_1" },
        target: { entityId: "warehouse", storageSlotGroupId: "warehouse", slotId: depotItem },
      });
      blueprint.entities["proxy-belt"] = {
        id: "proxy-belt", definitionId: "belt_straight_1x1", position: { x: 27, y: 4 }, rotation: 0, config: {}, tags: [],
      };
      blueprint.entityOrder.push("proxy-belt");
      blueprint.slotLinks.push({
        id: "incoming-depot-proxy", linkType: "share-all",
        source: { entityId: "proxy-belt", storageSlotGroupId: "item_buffer", slotId: "slot_1" },
        target: { entityId: "depot", storageSlotGroupId: "unloader_buffer", slotId: "slot_1" },
      });
    });
  });

  it.each(["侧格可用", "侧格占用"] as const)(
    "同一歧义入口改选气液或停供时复用真实供给且不向旁路串料（%s）",
    async layout => {
      const gas = "item_gas_xiranite";
      const target = {
        kind: "fluid", entityId: "mixed", portId: "fluid_input/in_w",
        position: { x: 10, y: 28 }, edge: "WEST", sourcePosition: { x: 9, y: 28 }, sourceEdge: "EAST",
        status: "ambiguous", automaticItemId: null, itemIds: [water, gas],
      } as const;
      await openSession(async ({ simulation, controller, input, analysis }) => {
        expect(analysis.fluid.find(value => value.entityId === "uncertain")?.itemIds)
          .toContain("item_gas_copper_bright_turbid");
        const gasSources = Object.values(input.entities).filter(entity => entity.definitionId === "cheat_infinite_gas");
        expect(gasSources).toHaveLength(2);
        expect(new Set(gasSources.map(entity => `${entity.position.x},${entity.position.y}`)).size).toBe(2);
        expect(Object.values(input.entities).find(entity => entity.position.x === target.sourcePosition.x
          && entity.position.y === target.sourcePosition.y)?.definitionId)
          .toBe(layout === "侧格占用" ? "pipe_admission" : "pipe_converger");
        expect(Object.values(input.entities).filter(entity => entity.definitionId === "cheat_infinite_liquid"
          && entity.config["storageSlotGroups[1].slots[0].initialItemType"] === null)).toHaveLength(2);
        await expect(simulation.internalActions.syncToTick(8)).resolves.toMatchObject({ status: "ready" });
        expect(stock(simulation, "liquid-sink", water)).toBe(0);
        expect(stock(simulation, "gas-sink", gas)).toBe(0);

        await controller.applyFluid(simulation, target, water);
        await expect(simulation.internalActions.syncToTick(28)).resolves.toMatchObject({ status: "ready" });
        expect(stock(simulation, "liquid-sink", water)).toBeGreaterThan(0);
        expect(stock(simulation, "gas-sink", gas)).toBe(0);

        await controller.applyFluid(simulation, target, gas);
        await controller.applyFluid(simulation, target, gas);
        await expect(simulation.internalActions.syncToTick(52)).resolves.toMatchObject({ status: "ready" });
        expect(stock(simulation, "gas-sink", gas)).toBeGreaterThan(0);
        expect(stock(simulation, "neighbor-pipe", gas)).toBe(0);
        expect(stock(simulation, "neighbor-pipe", water)).toBe(0);

        await controller.applyFluid(simulation, target, null);
        await expect(simulation.internalActions.syncToTick(75)).resolves.toMatchObject({ status: "ready" });
        const settledGas = stock(simulation, "gas-sink", gas);
        await expect(simulation.internalActions.syncToTick(100)).resolves.toMatchObject({ status: "ready" });
        expect(stock(simulation, "gas-sink", gas)).toBe(settledGas);
      }, false, blueprint => {
        const occupied = layout === "侧格占用" ? [
          ["occupied-west", "belt_straight_1x1", 8, 28, 0],
          ["occupied-south", "belt_straight_1x1", 9, 29, 0],
        ] as const : [];
        const network = [
          ...occupied,
          ["mixed", "pipe_admission", 10, 28, 270], ["split", "pipe_splitter", 11, 28, 270],
          ["water-pipe", "pipe_straight_1x1", 12, 28, 0], ["liquid-sink", "liquid_storager_1", 13, 27, 0],
          ["gas-pipe", "pipe_straight_1x1", 11, 27, 270], ["gas-sink", "gas_storager_1", 10, 24, 270],
          ["neighbor-pipe", "pipe_straight_1x1", 9, 27, 270],
        ] as const;
        for (const [id, definitionId, x, y, rotation] of network) {
          blueprint.entities[id] = { id, definitionId, position: { x, y }, rotation, config: {}, tags: [] };
          blueprint.entityOrder.push(id);
        }
        blueprint.entities["gas-pipe"]!.config["portGroups[0].ports[0].acceptRule"] =
          { base: { kind: "item", itemId: gas }, exclude: [] };
      }, analysis => ({ ...analysis, fluid: [...analysis.fluid, target] }));
    },
  );

  it("Registry 缺气源时，分享拒绝不可用气体且保留其它合法供给", async () => {
    const gas = "item_gas_xiranite";
    const snapshot = snapshotRegistry(createRegistryContract());
    const cleanerId = "liquid_cleaner_1";
    const cleanerRecipe = snapshot.recipeDefinitions.find(recipe => recipe.machineId === cleanerId)!;
    const registry = createRegistryContract({
      ...snapshot,
      entityDefinitions: snapshot.entityDefinitions.filter(definition => definition.id !== "cheat_infinite_gas")
        .map(definition => definition.id !== cleanerId ? definition : {
          ...definition,
          portGroups: definition.portGroups.map(group => ({
            ...group, ports: group.ports.map(port => ({
              ...port, acceptRule: { base: { kind: "domain" as const, flags: FluidDomain }, exclude: [] },
            })),
          })),
          storageSlotGroups: definition.storageSlotGroups.map(group => ({
            ...group, slots: group.slots.map(slot => ({ ...slot, itemFilterType: FluidDomain })),
          })),
        }),
      recipeDefinitions: [...snapshot.recipeDefinitions, {
        ...cleanerRecipe, id: "test-cleaner-gas", inputs: [{ itemId: gas, amount: 1 }],
      }],
    });
    await openSession(async ({ simulation, analysis, input, editor }) => {
      const target = analysis.fluid.find(value => value.entityId === "uncertain")!;
      expect(target).toMatchObject({ status: "ambiguous", itemIds: expect.arrayContaining([gas]) });
      const url = "https://planner.example/?embed=blueprint&blueprintUrl=scene.json";
      const session = (href: string) => {
        const options = parseBlueprintEmbedOptions(href);
        if (options.layoutUrl !== undefined) throw new Error("本用例使用已解析的单图。");
        return createBlueprintEmbedSupplySession({ document: editor.document.getSnapshot(), registry, options,
          activeActivityIds: [], href });
      };
      const selectedPlant = { kind: "plant", entityId: "target", itemId: crop } as const;
      const linked = session(url).bind(simulation).createUrl([
        { kind: "fluid", entityId: target.entityId, portId: target.portId, itemId: gas },
        selectedPlant,
      ]);
      const restored = session(linked.href).bind(simulation);
      expect(restored.rejectedOverrides).toBe(true);
      expect(restored.initialSelections).toEqual([selectedPlant]);
      await expect(restored.apply(target, gas)).rejects.toThrow();
      const copied = restored.createUrl(restored.initialSelections);
      expect(session(copied.href).bind(simulation).rejectedOverrides).toBe(false);

      expect(Object.values(input.entities).some(entity => entity.definitionId === "cheat_infinite_gas")).toBe(false);
      expect(Object.values(input.entities).some(entity => entity.definitionId === "cheat_infinite_liquid")).toBe(true);
      await expect(simulation.internalActions.syncToTick(18)).resolves.toMatchObject({ status: "ready" });
      expect(stock(simulation, "furnace", water)).toBe(1);
      expect(stock(simulation, "dark-furnace", water)).toBe(1);
      expect(stock(simulation, "cleaner", gas)).toBe(0);
    }, false, undefined, undefined, registry);
  });

  it("运行中只补所选采种机的相容余量一次，消耗后同选不会回填", async () => {
    await openSession(async ({ simulation, analysis, controller, editor }) => {
      const target = analysis.plants.find(value => value.entityId === "target")!;
      expect(target.itemIds).toContain(crop);
      expect(target.itemIds).not.toContain(seed);
      expect(stock(simulation, "target", crop)).toBe(7);
      expect(stock(simulation, "neighbor", crop)).toBe(0);
      await controller.applyPlant(simulation, target, crop);
      expect(stock(simulation, "target", crop)).toBe(50);
      await expect(simulation.internalActions.syncToTick(18)).resolves.toMatchObject({ status: "ready" });
      const remaining = stock(simulation, "target", crop);
      expect(remaining).toBeLessThan(50);
      expect(stock(simulation, "target", seed)).toBeGreaterThan(0);
      await controller.applyPlant(simulation, target, crop);
      expect(stock(simulation, "target", crop)).toBe(remaining);
      expect(stock(simulation, "neighbor", crop)).toBe(0);
      expect(editor.document.getSnapshot().entities.target?.config["storageSlotGroups[0].slots[0].initialCount"]).toBe(7);
    });
  });

  it("运行中供料请求失败可原值重试，换料后沿真实路径供给新物料", async () => {
    await openSession(async ({ simulation, analysis, controller }) => {
      const target = analysis.fluid.find(value => value.entityId === "uncertain")!;
      const sewage = "item_liquid_sewage";
      const polymer = "item_liquid_xiranite_poly";
      expect(target).toMatchObject({ status: "ambiguous", automaticItemId: null });
      expect(stock(simulation, "cleaner", sewage)).toBe(0);
      const patch = vi.spyOn(simulation.actions, "patchRuntimeSlot")
        .mockRejectedValueOnce(new Error("一次性 Worker 拒绝"));
      try {
        await expect(controller.applyFluid(simulation, target, sewage)).rejects.toThrow("一次性 Worker 拒绝");
        await controller.applyFluid(simulation, target, sewage);
        const requestedItem = patch.mock.calls.map(([change]) => change);
        expect(requestedItem).toEqual([
          expect.objectContaining({ itemType: sewage, count: 480, ignoreStock: false }),
          expect.objectContaining({ itemType: null, count: 0, ignoreStock: false }),
          expect.objectContaining({ itemType: sewage, count: 480, ignoreStock: false }),
        ]);
        await expect(simulation.internalActions.syncToTick(18)).resolves.toMatchObject({ status: "ready" });
        expect(stock(simulation, "cleaner", sewage)).toBeGreaterThan(0);
        await controller.applyFluid(simulation, target, null);
        await expect(simulation.internalActions.syncToTick(220)).resolves.toMatchObject({ status: "ready" });
        expect(stock(simulation, "cleaner", sewage)).toBe(0);
        await controller.applyFluid(simulation, target, polymer);
        await expect(simulation.internalActions.syncToTick(238)).resolves.toMatchObject({ status: "ready" });
        expect(stock(simulation, "cleaner", polymer)).toBeGreaterThan(0);
        expect(stock(simulation, "cleaner", sewage)).toBe(0);
      } finally { patch.mockRestore(); }
    });
  });

  it("分享链接恢复的植物选择在启动时生效，预热消耗后同选仍不回填", async () => {
    await openSession(async ({ simulation, analysis, controller }) => {
      const target = analysis.plants.find(value => value.entityId === "target")!;
      expect(stock(simulation, "target", crop)).toBe(50);
      await expect(simulation.internalActions.syncToTick(18)).resolves.toMatchObject({ status: "ready" });
      expect(stock(simulation, "target", seed)).toBeGreaterThan(0);
      const remaining = stock(simulation, "target", crop);
      await controller.applyPlant(simulation, target, crop);
      expect(stock(simulation, "target", crop)).toBe(remaining);
      expect(stock(simulation, "neighbor", crop)).toBe(0);
    }, true);
  });
});
