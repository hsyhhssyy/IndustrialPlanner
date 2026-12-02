// @vitest-environment node
import { expect, it } from "vitest";
import { CompactLayoutSearch } from "@/blueprint-planner/compact-layout";
import { getPlannerPorts } from "@/blueprint-planner/geometry";
import type { PlannerNetwork, PlannerWire } from "@/blueprint-planner/model";
import { createPlainNode } from "@/blueprint-planner/placement";
import { createRecipeNode } from "@/blueprint-planner/production-network";
import { PlannerRouter } from "@/blueprint-planner/router";
import type { PlannerSearchStatistics } from "@/blueprint-planner/search-types";
import { restrictPort } from "@/blueprint-planner/wiring";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createRegistryContract } from "@/registry";
import fixture from "./fixtures/separator-core.json";

const outline = { width: 49, height: 66 };

function emptyStatistics(): PlannerSearchStatistics {
  return { seed: 1, strategy: "compact", outline, evaluations: 0, evaluationLimit: 1,
    acceptedMoves: 0, routingAttempts: 0, initialWireLength: 0, finalWireLength: 0 };
}

it.each(["zero-cell", "minimum-one-cell", "blocked-alternate"] as const)(
  "自动初排优先保留可直接对接的物理端口：%s", async mode => {
    const registry = createRegistryContract();
    const water = "item_liquid_water";
    const recipe = registry.queries.findRecipeDefinition("r_chrono_liquid_furnace_refined_copper_from_copper_ore_basic")!;
    const splitter = createPlainNode(registry, "pipe_splitter", "splitter", "logistics");
    splitter.entity.position = { x: 13, y: 4 };
    splitter.entity.rotation = 180;
    const near = createRecipeNode(registry, recipe, "near", 30, "production");
    near.entity.position = { x: 14, y: 3 };
    const distant = createRecipeNode(registry, recipe, "distant", 30, "production");
    distant.entity.position = { x: 25, y: 5 };
    distant.entity.rotation = 90;
    const outputs = getPlannerPorts(registry, splitter.entity, splitter.definition, "output", water);
    const east = outputs.find(port => port.edge === "EAST")!;
    const west = outputs.find(port => port.edge === "WEST")!;
    for (const port of outputs) restrictPort(registry, splitter, port, port === east || port === west ? [water] : []);
    const input = (node: typeof near) => getPlannerPorts(registry, node.entity, node.definition, "input", water)[0]!;
    const nodes = [splitter, near, distant];
    if (mode === "blocked-alternate") {
      for (const port of outputs.filter(candidate => candidate !== east)) {
        const blocker = createPlainNode(registry, "pipe_straight_1x1", `obstacle-${port.portIndex}`, "logistics");
        blocker.entity.position = port.outside;
        nodes.push(blocker);
      }
    }
    const request = { ...(fixture.request as BlueprintPlannerRequest), manualLayout: undefined };
    const network: PlannerNetwork = { request, nodes, preferredGasCount: 0, slotLinks: [], initialSlots: [], baseSide: 2 };
    const wires: PlannerWire[] = [
      { source: east, target: input(near), itemIds: [water], perMinute: 30, minimumCells: mode === "minimum-one-cell" ? 1 : 0 },
      { source: west, target: input(distant), itemIds: [water], perMinute: 30, minimumCells: 0 },
    ];
    expect(wires[0]!.target.outside).toEqual(east.cell);
    expect(wires[0]!.target.cell).toEqual(east.outside);
    expect(wires[1]!.target.outside).toEqual({ x: 26, y: 4 });
    const statistical = emptyStatistics();
    const search = new CompactLayoutSearch(registry, network, wires, statistical);
    const poses = structuredClone(nodes.map(node => node.entity.position));
    expect(await search.advance(0, () => {})).toBe(mode === "zero-cell");
    expect(statistical.evaluations).toBe(0);
    if (mode !== "zero-cell") return;

    search.applyBest();
    expect(nodes.map(node => node.entity.position)).toEqual(poses);
    expect(wires.map(wire => wire.source.edge)).toEqual(["EAST", "WEST"]);
    expect(wires.map(wire => wire.perMinute)).toEqual([30, 30]);
    const router = new PlannerRouter(registry, nodes.map(node => node.entity), wires.flatMap(wire => [wire.source, wire.target]),
      { minimumX: 0, minimumY: 0, maximumX: outline.width - 1, maximumY: outline.height - 1, escapeLength: 0 });
    expect(await router.connect(wires[0]!.source, wires[0]!.target, () => {}, wires[0]!.minimumCells)).toBe(0);
    expect(await router.connect(wires[1]!.source, wires[1]!.target, () => {}, wires[1]!.minimumCells)).toBeGreaterThan(0);
    expect(router.routes).toHaveLength(2);
  },
);
