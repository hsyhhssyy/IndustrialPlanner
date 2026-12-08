import { expect, it } from "vitest";

import { createRegistryContract } from "@/registry";
import { WULING_REBUILDING_DEPOT } from "@/shared/regional-rebuilding-depot";
import { FactorioDenseWorkerRuntime } from "@/simulation/factorio-dense/factorio-dense-worker-runtime";
import type { SimulationHost } from "@/simulation/simulation-host";
import { loadBlueprintFromFile } from "../blueprint-test-helpers";
import {
  loadRegionalVersionResources,
  readRegionalBlueprintSoak,
  resolveRegionalNaturalResourceOreIds,
  runStagedRegionalBlueprintSimulation,
} from "../regional-production-audit";

const SCENARIO = "bio-wuling-rebuilding-depot-soak";
const SEED_MINUTE = 120;
const SEED_COUNT = 2_000;
const CUBE = "item_copper_bright_cube";
const FILTER_CORE = "item_filter_core";
const SOAK = readRegionalBlueprintSoak();

const BLUEPRINT_IDS = [
  "v1.7-bio-wuling-protocol-core",
  "v1.7-bio-wuling-tianwangping-aid",
  "v1.7-bio-wuling-yinglong-pass",
  "v1.7-bio-wuling-old-dam",
  "v1.7-bio-wuling-yuanyuan-zhuang",
];

function readDepot(host: SimulationHost) {
  const inventory = host.queries.getRegionalRebuildingDepotInventory();
  if (inventory === null) throw new Error("The Wuling rebuilding depot is unavailable.");
  return inventory;
}

async function seedDepot(host: SimulationHost, tickNumber: number): Promise<void> {
  // 仅本次复现进入已提交的本地 Dense 会话，按场景要求直接设置重建仓根槽。
  const { bridge } = host.internalActions as {
    readonly bridge?: { readonly runtime?: FactorioDenseWorkerRuntime };
  };
  const runtime = bridge?.runtime;
  const session = runtime instanceof FactorioDenseWorkerRuntime ? runtime["session"] : null;
  if (runtime === undefined || session === null || session.kernel.tickNumber !== tickNumber) {
    throw new Error(`Expected the local Dense session to be committed at tick ${tickNumber}.`);
  }
  const slot = session.topology.regionalRebuildingDepot?.inputs.find(({ itemId }) => itemId === CUBE);
  if (slot === undefined) throw new Error("The rebuilding depot has no Lucidolite Energy Brick slot.");

  const before = readDepot(host);
  session.kernel.state.writeSlotById(slot.slotId, {
    itemId: CUBE, count: SEED_COUNT, reserved: 0, ignoreStock: false,
  });
  runtime["invalidateBufferedFuture"](session);
  expect((await host.internalActions.syncToTick(tickNumber)).status).toBe("ready");
  const after = readDepot(host);
  expect(after).toEqual(before.map((item) => item.itemId === CUBE ? { ...item, count: SEED_COUNT } : item));
  expect(after.find(({ itemId }) => itemId === CUBE)?.count).toBe(SEED_COUNT);
  console.log(`[bio-depot] ${JSON.stringify({ event: "seeded", minute: SEED_MINUTE, tickNumber, before, after })}`);
}

it.skipIf(SOAK === undefined)("Bio-Hazard 武陵重建仓辉铜能量块长跑 [factorio-dense]", { timeout: 0 }, async () => {
  if (SOAK?.clock !== "simulation") {
    throw new Error("The rebuilding depot reproduction requires --simulation-minutes.");
  }
  const registry = createRegistryContract();
  const resources = loadRegionalVersionResources("wuling-1.7");
  const oreIds = resolveRegionalNaturalResourceOreIds(registry, resources.resources);
  const blueprints = BLUEPRINT_IDS.map((id) => loadBlueprintFromFile(`public/blueprints/${id}.json`));
  const placementsByBaseId = Object.fromEntries(blueprints.map(blueprint => [blueprint.baseId, [{ blueprint }]]));
  expect(Object.keys(placementsByBaseId)).toHaveLength(BLUEPRINT_IDS.length);
  console.log(`[bio-depot] ${JSON.stringify({ event: "placements", baseIds: Object.keys(placementsByBaseId) })}`);

  let minimum = { count: SEED_COUNT, minute: SEED_MINUTE };
  let firstBelowSeedMinute: number | null = null;
  let finalTick: number | null = null;
  await runStagedRegionalBlueprintSimulation({
    name: SCENARIO,
    regionTag: resources.regionTag,
    currentBaseId: "wuling_protocol_core",
    placementsByBaseId,
    regionalResources: resources.resources,
    enableRegionalWarehouseCapacity: true,
    stockActions: [
      { atMinute: 0, action: "fill", itemIds: oreIds },
      { atMinute: 60, action: "fill", itemIds: ["item_xiranite_powder"] },
    ],
    measurement: { startMinute: 60, durationMinutes: 1 },
    timeoutMs: 1_700_000,
    engineKind: "factorio-dense",
    registry,
    soak: SOAK,
    afterMinute: async (host, minute, tickNumber) => {
      if (minute < SEED_MINUTE) return;
      if (minute === SEED_MINUTE) await seedDepot(host, tickNumber);

      const inventory = readDepot(host);
      const count = inventory.find(({ itemId }) => itemId === CUBE)?.count;
      if (count === undefined) throw new Error("The rebuilding depot lost the Lucidolite Energy Brick slot.");
      if (count < minimum.count) minimum = { count, minute };
      if (count < SEED_COUNT) firstBelowSeedMinute ??= minute;

      const minutesAfterSeed = minute - SEED_MINUTE;
      const finished = minute === SOAK.minutes;
      if (minutesAfterSeed % 60 !== 0 && !finished) return;

      const warehouse = host.queries.getWarehouseStats();
      const trackedItems = [...WULING_REBUILDING_DEPOT.recipe.inputs.map(({ itemId }) => itemId), FILTER_CORE];
      const rates = Object.fromEntries(trackedItems.map(itemId => {
        const stats = warehouse?.items[itemId];
        return [itemId, { producedPerMinute: stats?.producedPerMinute, consumedPerMinute: stats?.consumedPerMinute }];
      }));
      console.log(`[bio-depot] ${JSON.stringify({
        event: finished ? "result" : "sample",
        minute,
        minutesAfterSeed,
        tickNumber,
        inventory,
        cubeDelta: count - SEED_COUNT,
        minimum,
        firstBelowSeedMinute,
        rates,
      })}`);
      if (finished) finalTick = tickNumber;
    },
  });
  expect(finalTick).not.toBeNull();
});
