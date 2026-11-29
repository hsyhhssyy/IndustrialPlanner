import { describe, expect, it } from "vitest";
import { createRegistryContract } from "@/registry";

const registry = createRegistryContract();

describe("热能池燃料定义", () => {
  it("通过热能池 Registry 查询发现高容武陵电池发电配方", () => {
    const thermalBank = registry.queries.findEntityDefinition("power_sta_1");
    const battery = registry.queries.findItemDefinition("item_proc_battery_6");
    const recipe = registry.queries.findRecipeDefinition("r_power_gen_battery_6");

    expect(thermalBank).not.toBeNull();
    expect(battery).not.toBeNull();
    expect(recipe).toMatchObject({
      id: "r_power_gen_battery_6",
      machineId: "power_sta_1",
      recipeType: "immediate-consume",
      durationSeconds: 40,
      inputs: [{ itemId: "item_proc_battery_6", amount: 1 }],
      outputs: [],
      powerOutput: 6400,
    });
    expect(registry.queries.findRecipeDefinitionsByMachine("power_sta_1")).toContain(recipe);
  });
});
