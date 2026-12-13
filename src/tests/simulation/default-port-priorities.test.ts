import { describe, expect, it } from "vitest";
import { createRegistryContract } from "@/registry";
import { compileSimulationTopology } from "@/simulation/topology/compiler";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "./blueprint-test-helpers";
import { runBlueprintSimulation } from "./blueprint-runner";

const directory = "src/tests/fixtures/blueprints/simulation/default-port-priorities";
const cases = [
  ["stash-splitter-last", [9, 9, 1, 9, 9, 5]],
  ["stash-belt-last", [1, 1, 9, 9, 9, 5]],
  ["stash-custom", [5, 5, 5, 2, 5, 5]],
  ["stash-rotated", [9, 9, 1, 9, 9, 5]],
  ["solid-converger-splitter-last", [9, 9, 1, 5]],
  ["solid-converger-line-last", [1, 1, 9, 5]],
  ["fluid-converger-splitter-last", [9, 9, 1, 5]],
  ["fluid-converger-line-last", [1, 1, 9, 5]],
  ["inlet-pipe-last", [1, 9]],
  ["outlet-converger", [9, 5]],
  // AI-REMOVED 2026-12-13:
  // Reason: 旧预期让单口液体物流改变固体仲裁，并为单口液体出口分配优先级。
  // Trigger: 默认优先级按共享存储且同方向、同物品域、同运输类型的多口组计算。
  // Evidence: 精炼炉的液体入、出口各只有一口，固体上游仅比较传送带。
  // Replacement: 保留同一布局和拓扑断言，更新至下方预期。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // ["liquid-refinery-mixed-logistics", [9, 1, 1, 9, 9, 9, 5, 5]],
  ["liquid-refinery-mixed-logistics", [1, 9, 9, 5, 5, 9, 5, 5]],
] as const;

describe("拓扑默认端口组合规则", () => {
  it.each(cases)("%s 的端口与调度表一致且不改写输入蓝图", async (name, expected) => {
    const blueprint = loadBlueprintFromFile(`${directory}/${name}.schema7.json`);
    const document = createWorldDocumentFromBlueprint(blueprint);
    const before = JSON.stringify({ blueprint, document });
    const registry = createRegistryContract();
    const topology = compileSimulationTopology({ document, registry, simulationMode: "single-base", poweredEntityIds: new Set() });
    const device = topology.devices["device:target"]!;
    const ports = device.portIds.map((id) => topology.ports[id]!);
    expect(ports.map((port) => port.priorityGroup)).toEqual(expected);
    expect(ports.map((port) => device.routing[`${port.portGroupId}.${port.portDefinitionId}`]!.priorityGroup)).toEqual(expected);
    const report = await runBlueprintSimulation({ blueprint, registry, engineKind: "factorio-dense", maxTickNumber: 2 });
    expect(report.topology.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(report.execution.totalTicksCaptured).toBeGreaterThan(0);
    expect(JSON.stringify({ blueprint, document })).toBe(before);
  });
});
