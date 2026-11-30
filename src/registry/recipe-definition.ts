import { CROP_RECIPES } from "./crop-definitions";
import type { RecipeDefinition } from "@/domain/registry/types/recipe-definition";
import {
  // AI-REMOVED 2026-08-19:
  // Reason: 暗管入口隐藏销毁配方已退出，Registry 不再需要任意流体配方占位 ID。
  // Trigger: 用户明确要求暗管入口在所有模式下提交仓库并抛弃销毁机制。
  // Evidence: 本文件其余配方均未使用 FLUID_DOMAIN_RECIPE_ITEM_ID。
  // Replacement: None
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // FLUID_DOMAIN_RECIPE_ITEM_ID,
  RecipeItemDomainId,
} from "@/domain/shared/item-domain-flags";
import {
  ACTIVITY_LIMITED_FORMULA_1_TAG,
  ACTIVITY_LIMITED_FORMULA_2_TAG,
} from "@/shared/registry/activity-availability";
import { CONSUMPTION_RECIPE_TAG } from "@/shared/consumption-channel";
import { TOOLBOX_HIDDEN_RECIPE_TAG } from "@/shared/registry/recipe-visibility";
import { MAGIC_SPAWNER_FORMATION, MAGIC_SPAWNER_RANGE_DEVICE_IDS } from "@/shared/magic-spawner-range";
import {
  WATER_PURIFIER_BYPRODUCT_RECIPE_ID,
  WATER_PURIFIER_COLLECT_RECIPE_ID,
  WATER_PURIFIER_NODE_ENTITY_ID,
  WATER_PURIFIER_OUTPUT_ITEM_ID,
} from "@/shared/water-purifier-node";

export const WASTE_TREATMENT_GAS_ITEM_ID = "item_gas_copper_bright_turbid";

// AI-CORRECTION 2026-07-19: 历史注释中的 item_/item_port_ 设备 ID 保留作来源审计；
// 当前 RecipeDefinition.machineId 必须引用已移除前缀的 EntityDefinition.id。
/**
 * 明晦炉与分影明晦炉共用的周期转化程序。
 * effects 顺序固定为：单侧明、单侧晦、双侧配对成衡。
 */
// AI-CORRECTION 2026-11-26: 周期归阵列定义，物料映射和分层概率归下方六条配方。
export const RECIPE_DEFINITIONS: RecipeDefinition[] = [
  ...CROP_RECIPES,
  { id: "r_squirter_water_environment", nameKey: "registry.entity.squirter_1.name", durationSeconds: 1, inputs: [{ itemId: "item_liquid_water", amount: 1 }], outputs: [], machineId: "squirter_1", recipeType: "immediate-consume", tags: [TOOLBOX_HIDDEN_RECIPE_TAG], environmentOutput: { itemId: "item_liquid_water", rangeId: "irrigation" } },
  {
    id: "r_crusher_originium_powder_basic",
    nameKey: "registry.recipe.r_crusher_originium_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_originium_ore", amount: 1 }],
    outputs: [{ itemId: "item_originium_powder", amount: 1 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_iron_nugget_from_iron_ore_basic",
    nameKey: "registry.recipe.r_furnace_iron_nugget_from_iron_ore_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_ore", amount: 1 }],
    outputs: [{ itemId: "item_iron_nugget", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_iron_nugget_from_iron_powder_basic",
    nameKey: "registry.recipe.r_furnace_iron_nugget_from_iron_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_powder", amount: 1 }],
    outputs: [{ itemId: "item_iron_nugget", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_liquid_furnace_refined_copper_from_copper_ore_basic",
    nameKey: "registry.recipe.r_chrono_liquid_furnace_refined_copper_from_copper_ore_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_ore", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [
      { itemId: "item_copper_nugget", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    machineId: "furnance_1_liquid",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_wastewater_treatment_void_wastewater_basic",
    nameKey: "registry.recipe.r_chrono_wastewater_treatment_void_wastewater_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_sewage", amount: 1 }],
    outputs: [],
    machineId: "liquid_cleaner_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_wastewater_treatment_void_xiranite_waste_liquid_basic",
    nameKey: "registry.recipe.r_chrono_wastewater_treatment_void_xiranite_waste_liquid_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_xiranite_poly", amount: 1 }],
    outputs: [],
    machineId: "liquid_cleaner_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_wastewater_treatment_void_inert_xiranite_waste_liquid_basic",
    nameKey: "registry.recipe.r_chrono_wastewater_treatment_void_inert_xiranite_waste_liquid_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_xiranite_lowpoly", amount: 1 }],
    outputs: [],
    machineId: "liquid_cleaner_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_wastewater_treatment_void_turbid_lucidolite_gas_basic",
    nameKey: "registry.item.item_gas_copper_bright_turbid.name",
    durationSeconds: 2,
    inputs: [{ itemId: WASTE_TREATMENT_GAS_ITEM_ID, amount: 1 }],
    outputs: [],
    machineId: "liquid_cleaner_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: WATER_PURIFIER_COLLECT_RECIPE_ID,
    nameKey: "registry.recipe.r_water_purifier_node_collect_sewage_basic.name",
    durationSeconds: 1,
    inputs: [{ itemId: "item_liquid_sewage", amount: 2 }],
    outputs: [{ itemId: "item_liquid_sewage", amount: 2 }],
    machineId: WATER_PURIFIER_NODE_ENTITY_ID,
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: WATER_PURIFIER_BYPRODUCT_RECIPE_ID,
    nameKey: "registry.recipe.r_water_purifier_node_xiranite_waste_from_sewage_basic.name",
    durationSeconds: 1,
    inputs: [{ itemId: "item_liquid_sewage", amount: 30 }],
    outputs: [{ itemId: WATER_PURIFIER_OUTPUT_ITEM_ID, amount: 1 }],
    machineId: WATER_PURIFIER_NODE_ENTITY_ID,
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_winder_copper_equip_script_from_refined_copper_and_xiranite_basic",
    nameKey: "registry.recipe.r_chrono_winder_copper_equip_script_from_refined_copper_and_xiranite_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_copper_cmpt", amount: 10 },
      { itemId: "item_xiranite_powder", amount: 10 },
    ],
    outputs: [{ itemId: "item_equip_script_4_1", amount: 1 }],
    machineId: "winder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_mix_pool_xiranite_waste_liquids_from_liquid_xiranite_and_wastewater_basic",
    nameKey: "registry.recipe.r_chrono_mix_pool_xiranite_waste_liquids_from_liquid_xiranite_and_wastewater_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_liquid_xiranite", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    outputs: [
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    machineId: "mix_pool_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_mix_pool_xiranite_waste_liquids_from_liquid_xiranite_and_wastewater_basic_large",
    nameKey: "registry.recipe.r_chrono_mix_pool_xiranite_waste_liquids_from_liquid_xiranite_and_wastewater_basic_large.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_liquid_xiranite", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    outputs: [
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    machineId: "mix_pool_2",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_mix_pool_inert_waste_liquid_water_slag_from_waste_liquid_and_iron_powder_basic",
    nameKey: "registry.recipe.r_chrono_mix_pool_inert_waste_liquid_water_slag_from_waste_liquid_and_iron_powder_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_liquid_xiranite_poly", amount: 2 },
      { itemId: "item_iron_powder", amount: 1 },
    ],
    outputs: [
      { itemId: "item_liquid_sewage", amount: 1 },
      { itemId: "item_xiranite_poly", amount: 1 },
    ],
    machineId: "mix_pool_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_mix_pool_inert_waste_liquid_water_slag_from_waste_liquid_and_iron_powder_basic_large",
    nameKey: "registry.recipe.r_chrono_mix_pool_inert_waste_liquid_water_slag_from_waste_liquid_and_iron_powder_basic_large.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_liquid_xiranite_poly", amount: 2 },
      { itemId: "item_iron_powder", amount: 1 },
    ],
    outputs: [
      { itemId: "item_liquid_sewage", amount: 1 },
      { itemId: "item_xiranite_poly", amount: 1 },
    ],
    machineId: "mix_pool_2",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_chrono_tools_asm_medium_wuling_battery_from_waste_slag_and_originium_enr_powder_basic",
    nameKey: "registry.recipe.r_chrono_tools_asm_medium_wuling_battery_from_waste_slag_and_originium_enr_powder_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_xiranite_poly", amount: 5 },
      { itemId: "item_originium_enr_powder", amount: 20 },
    ],
    outputs: [{ itemId: "item_proc_battery_5", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_iron_powder_from_iron_nugget_basic",
    nameKey: "registry.recipe.r_crusher_iron_powder_from_iron_nugget_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_nugget", amount: 1 }],
    outputs: [{ itemId: "item_iron_powder", amount: 1 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_copper_powder_from_copper_nugget_basic",
    nameKey: "registry.recipe.r_crusher_copper_powder_from_copper_nugget_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_nugget", amount: 1 }],
    outputs: [{ itemId: "item_copper_powder", amount: 1 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_quartz_powder_from_quartz_glass_basic",
    nameKey: "registry.recipe.r_crusher_quartz_powder_from_quartz_glass_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_quartz_glass", amount: 1 }],
    outputs: [{ itemId: "item_quartz_powder", amount: 1 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_carbon_powder_from_carbon_mtl_basic",
    nameKey: "registry.recipe.r_crusher_carbon_powder_from_carbon_mtl_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_carbon_mtl", amount: 1 }],
    outputs: [{ itemId: "item_carbon_powder", amount: 2 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_crystal_powder_from_crystal_shell_basic",
    nameKey: "registry.recipe.r_crusher_crystal_powder_from_crystal_shell_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_crystal_shell", amount: 1 }],
    outputs: [{ itemId: "item_crystal_powder", amount: 1 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_moss_powder_1_from_moss_1_basic",
    nameKey: "registry.recipe.r_crusher_moss_powder_1_from_moss_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_1", amount: 1 }],
    outputs: [{ itemId: "item_plant_moss_powder_1", amount: 2 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_moss_powder_2_from_moss_2_basic",
    nameKey: "registry.recipe.r_crusher_moss_powder_2_from_moss_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_2", amount: 1 }],
    outputs: [{ itemId: "item_plant_moss_powder_2", amount: 2 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_seedcol_moss_seed_from_moss_basic",
    nameKey: "registry.recipe.r_seedcol_moss_seed_from_moss_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_3", amount: 1 }],
    outputs: [{ itemId: "item_plant_moss_seed_3", amount: 2 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_seedcol_moss_seed_1_from_moss_1_basic",
    nameKey: "registry.recipe.r_seedcol_moss_seed_1_from_moss_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_1", amount: 1 }],
    outputs: [{ itemId: "item_plant_moss_seed_1", amount: 2 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_seedcol_moss_seed_2_from_moss_2_basic",
    nameKey: "registry.recipe.r_seedcol_moss_seed_2_from_moss_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_2", amount: 1 }],
    outputs: [{ itemId: "item_plant_moss_seed_2", amount: 2 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_seedcol_bbflower_seed_from_bbflower_basic",
    nameKey: "registry.recipe.r_seedcol_bbflower_seed_from_bbflower_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_bbflower_1", amount: 1 }],
    outputs: [{ itemId: "item_plant_bbflower_seed_1", amount: 2 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_seedcol_grass_seed_1_from_grass_1_basic",
    nameKey: "registry.recipe.r_seedcol_grass_seed_1_from_grass_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_grass_1", amount: 1 }],
    outputs: [{ itemId: "item_plant_grass_seed_1", amount: 1 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_seedcol_grass_seed_2_from_grass_2_basic",
    nameKey: "registry.recipe.r_seedcol_grass_seed_2_from_grass_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_grass_2", amount: 1 }],
    outputs: [{ itemId: "item_plant_grass_seed_2", amount: 1 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_planter_moss_from_moss_seed_basic",
    nameKey: "registry.recipe.r_planter_moss_from_moss_seed_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_seed_3", amount: 1 }],
    outputs: [{ itemId: "item_plant_moss_3", amount: 1 }],
    machineId: "planter_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_planter_moss_1_from_moss_seed_1_basic",
    nameKey: "registry.recipe.r_planter_moss_1_from_moss_seed_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_seed_1", amount: 1 }],
    outputs: [{ itemId: "item_plant_moss_1", amount: 1 }],
    machineId: "planter_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_planter_moss_2_from_moss_seed_2_basic",
    nameKey: "registry.recipe.r_planter_moss_2_from_moss_seed_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_seed_2", amount: 1 }],
    outputs: [{ itemId: "item_plant_moss_2", amount: 1 }],
    machineId: "planter_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_planter_bbflower_from_bbflower_seed_basic",
    nameKey: "registry.recipe.r_planter_bbflower_from_bbflower_seed_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_bbflower_seed_1", amount: 1 }],
    outputs: [{ itemId: "item_plant_bbflower_1", amount: 1 }],
    machineId: "planter_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_moss_powder_from_moss_basic",
    nameKey: "registry.recipe.r_crusher_moss_powder_from_moss_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_3", amount: 1 }],
    outputs: [{ itemId: "item_plant_moss_powder_3", amount: 3 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_bbflower_powder_from_bbflower_basic",
    nameKey: "registry.recipe.r_crusher_bbflower_powder_from_bbflower_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_bbflower_1", amount: 1 }],
    outputs: [{ itemId: "item_plant_bbflower_powder_1", amount: 2 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_grass_powder_1_from_grass_1_basic",
    nameKey: "registry.recipe.r_crusher_grass_powder_1_from_grass_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_grass_1", amount: 1 }],
    outputs: [{ itemId: "item_plant_grass_powder_1", amount: 2 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_crusher_grass_powder_2_from_grass_2_basic",
    nameKey: "registry.recipe.r_crusher_grass_powder_2_from_grass_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_grass_2", amount: 1 }],
    outputs: [{ itemId: "item_plant_grass_powder_2", amount: 2 }],
    machineId: "grinder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_thickener_iron_enr_powder_from_iron_and_moss_powder_basic",
    nameKey: "registry.recipe.r_thickener_iron_enr_powder_from_iron_and_moss_powder_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_powder", amount: 2 },
      { itemId: "item_plant_moss_powder_3", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_powder", amount: 1 }],
    machineId: "thickener_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_thickener_quartz_enr_powder_from_quartz_and_moss_powder_basic",
    nameKey: "registry.recipe.r_thickener_quartz_enr_powder_from_quartz_and_moss_powder_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_quartz_powder", amount: 2 },
      { itemId: "item_plant_moss_powder_3", amount: 1 },
    ],
    outputs: [{ itemId: "item_quartz_enr_powder", amount: 1 }],
    machineId: "thickener_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_iron_enr_from_iron_enr_powder_basic",
    nameKey: "registry.recipe.r_furnace_iron_enr_from_iron_enr_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_powder", amount: 1 }],
    outputs: [{ itemId: "item_iron_enr", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "furnance_activity_xiranite_nugget_1",
    nameKey: "registry.recipe.furnance_activity_xiranite_nugget_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_xiranite_powder", amount: 1 }],
    outputs: [{ itemId: "item_activity_xiranite_nugget", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "furnance_activity_xiranite_enr_nugget_1",
    nameKey: "registry.recipe.furnance_activity_xiranite_enr_nugget_1.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_xiranite_enr_powder", amount: 1 }],
    outputs: [{ itemId: "item_activity_xiranite_enr_nugget", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "r_furnace_quartz_glass_from_quartz_sand_basic",
    nameKey: "registry.recipe.r_furnace_quartz_glass_from_quartz_sand_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_quartz_sand", amount: 1 }],
    outputs: [{ itemId: "item_quartz_glass", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_crystal_shell_from_originium_ore_basic",
    nameKey: "registry.recipe.r_furnace_crystal_shell_from_originium_ore_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_originium_ore", amount: 1 }],
    outputs: [{ itemId: "item_crystal_shell", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_quartz_glass_from_quartz_powder_basic",
    nameKey: "registry.recipe.r_furnace_quartz_glass_from_quartz_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_quartz_powder", amount: 1 }],
    outputs: [{ itemId: "item_quartz_glass", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_crystal_shell_from_crystal_powder_basic",
    nameKey: "registry.recipe.r_furnace_crystal_shell_from_crystal_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_crystal_powder", amount: 1 }],
    outputs: [{ itemId: "item_crystal_shell", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_crystal_powder_from_originium_powder_basic",
    nameKey: "registry.recipe.r_furnace_crystal_powder_from_originium_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_originium_powder", amount: 1 }],
    outputs: [{ itemId: "item_crystal_powder", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_crystal_enr_powder_from_originium_enr_powder_basic",
    nameKey: "registry.recipe.r_furnace_crystal_enr_powder_from_originium_enr_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_originium_enr_powder", amount: 1 }],
    outputs: [{ itemId: "item_crystal_enr_powder", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_crystal_enr_from_crystal_enr_powder_basic",
    nameKey: "registry.recipe.r_furnace_crystal_enr_from_crystal_enr_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_crystal_enr_powder", amount: 1 }],
    outputs: [{ itemId: "item_crystal_enr", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_quartz_enr_from_quartz_enr_powder_basic",
    nameKey: "registry.recipe.r_furnace_quartz_enr_from_quartz_enr_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_quartz_enr_powder", amount: 1 }],
    outputs: [{ itemId: "item_quartz_enr", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_enr_from_carbon_enr_powder_basic",
    nameKey: "registry.recipe.r_furnace_carbon_enr_from_carbon_enr_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_carbon_enr_powder", amount: 1 }],
    outputs: [{ itemId: "item_carbon_enr", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_mtl_from_moss_1_basic",
    nameKey: "registry.recipe.r_furnace_carbon_mtl_from_moss_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_1", amount: 1 }],
    outputs: [{ itemId: "item_carbon_mtl", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_mtl_from_moss_2_basic",
    nameKey: "registry.recipe.r_furnace_carbon_mtl_from_moss_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_2", amount: 1 }],
    outputs: [{ itemId: "item_carbon_mtl", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_mtl_from_moss_3_basic",
    nameKey: "registry.recipe.r_furnace_carbon_mtl_from_moss_3_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_3", amount: 1 }],
    outputs: [{ itemId: "item_carbon_mtl", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_mtl_from_grass_1_basic",
    nameKey: "registry.recipe.r_furnace_carbon_mtl_from_grass_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_grass_1", amount: 1 }],
    outputs: [{ itemId: "item_carbon_mtl", amount: 2 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_mtl_from_grass_2_basic",
    nameKey: "registry.recipe.r_furnace_carbon_mtl_from_grass_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_grass_2", amount: 1 }],
    outputs: [{ itemId: "item_carbon_mtl", amount: 2 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_powder_from_moss_powder_1_basic",
    nameKey: "registry.recipe.r_furnace_carbon_powder_from_moss_powder_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_powder_1", amount: 1 }],
    outputs: [{ itemId: "item_carbon_powder", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_powder_from_moss_powder_2_basic",
    nameKey: "registry.recipe.r_furnace_carbon_powder_from_moss_powder_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_powder_2", amount: 1 }],
    outputs: [{ itemId: "item_carbon_powder", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_powder_from_moss_powder_3_basic",
    nameKey: "registry.recipe.r_furnace_carbon_powder_from_moss_powder_3_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_powder_3", amount: 3 }],
    outputs: [{ itemId: "item_carbon_powder", amount: 2 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_powder_from_grass_powder_1_basic",
    nameKey: "registry.recipe.r_furnace_carbon_powder_from_grass_powder_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_grass_powder_1", amount: 1 }],
    outputs: [{ itemId: "item_carbon_powder", amount: 2 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_powder_from_grass_powder_2_basic",
    nameKey: "registry.recipe.r_furnace_carbon_powder_from_grass_powder_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_grass_powder_2", amount: 1 }],
    outputs: [{ itemId: "item_carbon_powder", amount: 2 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_enr_powder_from_moss_enr_powder_1_basic",
    nameKey: "registry.recipe.r_furnace_carbon_enr_powder_from_moss_enr_powder_1_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_enr_powder_1", amount: 1 }],
    outputs: [{ itemId: "item_carbon_enr_powder", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_furnace_carbon_enr_powder_from_moss_enr_powder_2_basic",
    nameKey: "registry.recipe.r_furnace_carbon_enr_powder_from_moss_enr_powder_2_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_moss_enr_powder_2", amount: 1 }],
    outputs: [{ itemId: "item_carbon_enr_powder", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_component_iron_enr_cmpt_from_iron_enr_basic",
    nameKey: "registry.recipe.r_component_iron_enr_cmpt_from_iron_enr_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr", amount: 1 }],
    outputs: [{ itemId: "item_iron_enr_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_component_iron_cmpt_from_iron_nugget_basic",
    nameKey: "registry.recipe.r_component_iron_cmpt_from_iron_nugget_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_nugget", amount: 1 }],
    outputs: [{ itemId: "item_iron_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_component_copper_cmpt_from_copper_nugget_basic",
    nameKey: "registry.recipe.r_component_copper_cmpt_from_copper_nugget_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_nugget", amount: 1 }],
    outputs: [{ itemId: "item_copper_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_component_copper_enr_cmpt_from_copper_enr_basic",
    nameKey: "registry.recipe.r_component_copper_enr_cmpt_from_copper_enr_basic.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_copper_enr", amount: 5 }],
    outputs: [{ itemId: "item_copper_enr_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_component_activity_xiranite_cmpt_from_xiranite_powder_basic",
    nameKey: "registry.recipe.r_component_activity_xiranite_cmpt_from_xiranite_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_xiranite_powder", amount: 1 }],
    outputs: [{ itemId: "item_activity_xiranite_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_1_TAG],
  },
  {
    id: "r_component_activity_xiranite_enr_cmpt_from_xiranite_enr_powder_basic",
    nameKey: "registry.recipe.r_component_activity_xiranite_enr_cmpt_from_xiranite_enr_powder_basic.name",
    durationSeconds: 20,
    inputs: [{ itemId: "item_xiranite_enr_powder", amount: 1 }],
    outputs: [{ itemId: "item_activity_xiranite_enr_cmpt", amount: 2 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_1_TAG],
  },
  {
    id: "shaper_activity_xiranite_box_1",
    nameKey: "registry.recipe.shaper_activity_xiranite_box_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_activity_xiranite_nugget", amount: 1 }],
    outputs: [{ itemId: "item_activity_xiranite_box", amount: 1 }],
    machineId: "shaper_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "shaper_gas_activity_xiranite_enr_box_1",
    nameKey: "registry.recipe.shaper_gas_activity_xiranite_enr_box_1.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_activity_xiranite_enr_nugget", amount: 1 },
      { itemId: "item_gas_inert", amount: 5 },
    ],
    outputs: [{ itemId: "item_activity_xiranite_enr_box", amount: 1 }],
    machineId: "shaper_1_gas",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "component_activity_copper_poly_cmpt",
    nameKey: "registry.recipe.component_activity_copper_poly_cmpt.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_activity_copper_poly", amount: 5 }],
    outputs: [{ itemId: "item_activity_copper_poly_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "r_component_glass_cmpt_from_quartz_glass_basic",
    nameKey: "registry.recipe.r_component_glass_cmpt_from_quartz_glass_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_quartz_glass", amount: 1 }],
    outputs: [{ itemId: "item_glass_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_component_glass_enr_cmpt_from_quartz_enr_basic",
    nameKey: "registry.recipe.r_component_glass_enr_cmpt_from_quartz_enr_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_quartz_enr", amount: 1 }],
    outputs: [{ itemId: "item_glass_enr_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_thickener_originium_enr_powder_from_originium_and_moss_powder_basic",
    nameKey: "registry.recipe.r_thickener_originium_enr_powder_from_originium_and_moss_powder_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_originium_powder", amount: 2 },
      { itemId: "item_plant_moss_powder_3", amount: 1 },
    ],
    outputs: [{ itemId: "item_originium_enr_powder", amount: 1 }],
    machineId: "thickener_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_thickener_carbon_enr_powder_from_carbon_and_moss_powder_basic",
    nameKey: "registry.recipe.r_thickener_carbon_enr_powder_from_carbon_and_moss_powder_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_carbon_powder", amount: 2 },
      { itemId: "item_plant_moss_powder_3", amount: 1 },
    ],
    outputs: [{ itemId: "item_carbon_enr_powder", amount: 1 }],
    machineId: "thickener_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_thickener_crystal_enr_powder_from_crystal_and_moss_powder_basic",
    nameKey: "registry.recipe.r_thickener_crystal_enr_powder_from_crystal_and_moss_powder_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_crystal_powder", amount: 2 },
      { itemId: "item_plant_moss_powder_3", amount: 1 },
    ],
    outputs: [{ itemId: "item_crystal_enr_powder", amount: 1 }],
    machineId: "thickener_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_thickener_moss_enr_powder_1_from_moss_powder_1_and_moss_powder_basic",
    nameKey: "registry.recipe.r_thickener_moss_enr_powder_1_from_moss_powder_1_and_moss_powder_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_plant_moss_powder_1", amount: 2 },
      { itemId: "item_plant_moss_powder_3", amount: 1 },
    ],
    outputs: [{ itemId: "item_plant_moss_enr_powder_1", amount: 1 }],
    machineId: "thickener_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_thickener_moss_enr_powder_2_from_moss_powder_2_and_moss_powder_basic",
    nameKey: "registry.recipe.r_thickener_moss_enr_powder_2_from_moss_powder_2_and_moss_powder_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_plant_moss_powder_2", amount: 2 },
      { itemId: "item_plant_moss_powder_3", amount: 1 },
    ],
    outputs: [{ itemId: "item_plant_moss_enr_powder_2", amount: 1 }],
    machineId: "thickener_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_battery_from_iron_cmpt_and_originium_enr_powder_basic",
    nameKey: "registry.recipe.r_packaging_battery_from_iron_cmpt_and_originium_enr_powder_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_iron_enr_cmpt", amount: 10 },
      { itemId: "item_originium_enr_powder", amount: 15 },
    ],
    outputs: [{ itemId: "item_proc_battery_3", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_bomb_from_glass_cmpt_and_bbflower_powder_basic",
    nameKey: "registry.recipe.r_packaging_bomb_from_glass_cmpt_and_bbflower_powder_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_glass_cmpt", amount: 5 },
      { itemId: "item_plant_bbflower_powder_1", amount: 1 },
    ],
    outputs: [{ itemId: "item_proc_bomb_1", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_battery_1_from_glass_cmpt_and_originium_powder_basic",
    nameKey: "registry.recipe.r_packaging_battery_1_from_glass_cmpt_and_originium_powder_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_glass_cmpt", amount: 5 },
      { itemId: "item_originium_powder", amount: 10 },
    ],
    outputs: [{ itemId: "item_proc_battery_1", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_battery_2_from_iron_cmpt_and_originium_powder_basic",
    nameKey: "registry.recipe.r_packaging_battery_2_from_iron_cmpt_and_originium_powder_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_iron_cmpt", amount: 10 },
      { itemId: "item_originium_powder", amount: 15 },
    ],
    outputs: [{ itemId: "item_proc_battery_2", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_battery_4_from_xiranite_and_originium_enr_powder_basic",
    nameKey: "registry.recipe.r_packaging_battery_4_from_xiranite_and_originium_enr_powder_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_xiranite_powder", amount: 5 },
      { itemId: "item_originium_enr_powder", amount: 15 },
    ],
    outputs: [{ itemId: "item_proc_battery_4", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_bottled_rec_hp_4_from_iron_cmpt_and_iron_bottle_filled_grass_2_basic",
    nameKey: "registry.recipe.r_packaging_bottled_rec_hp_4_from_iron_cmpt_and_iron_bottle_filled_grass_2_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_iron_cmpt", amount: 10 },
      { itemId: "item_iron_bottle_filled_liquid_plant_grass_2", amount: 5 },
    ],
    outputs: [{ itemId: "item_bottled_rec_hp_4", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_bottled_food_4_from_iron_cmpt_and_iron_bottle_filled_grass_1_basic",
    nameKey: "registry.recipe.r_packaging_bottled_food_4_from_iron_cmpt_and_iron_bottle_filled_grass_1_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_iron_cmpt", amount: 10 },
      { itemId: "item_iron_bottle_filled_liquid_plant_grass_1", amount: 5 },
    ],
    outputs: [{ itemId: "item_bottled_food_4", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_bottled_rec_hp_5_from_copper_cmpt_and_copper_bottle_filled_grass_2_basic",
    nameKey: "registry.recipe.r_packaging_bottled_rec_hp_5_from_copper_cmpt_and_copper_bottle_filled_grass_2_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_copper_cmpt", amount: 10 },
      { itemId: "item_copper_bottle_filled_liquid_plant_grass_2", amount: 5 },
    ],
    outputs: [{ itemId: "item_bottled_rec_hp_5", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_bottled_food_5_from_copper_cmpt_and_copper_bottle_filled_grass_1_basic",
    nameKey: "registry.recipe.r_packaging_bottled_food_5_from_copper_cmpt_and_copper_bottle_filled_grass_1_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_copper_cmpt", amount: 10 },
      { itemId: "item_copper_bottle_filled_liquid_plant_grass_1", amount: 5 },
    ],
    outputs: [{ itemId: "item_bottled_food_5", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_packaging_activity_xiranite_enr_tool_from_activity_xiranite_enr_cmpt_and_copper_enr_basic",
    nameKey: "registry.recipe.r_packaging_activity_xiranite_enr_tool_from_activity_xiranite_enr_cmpt_and_copper_enr_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_activity_xiranite_enr_cmpt", amount: 1 },
      { itemId: "item_copper_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_activity_xiranite_enr_tool", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_1_TAG],
  },
  {
    id: "r_packaging_activity_xiranite_hulu_from_activity_xiranite_bottle_and_activity_xiranite_cmpt_basic",
    nameKey: "registry.recipe.r_packaging_activity_xiranite_hulu_from_activity_xiranite_bottle_and_activity_xiranite_cmpt_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_activity_xiranite_bottle", amount: 5 },
      { itemId: "item_activity_xiranite_cmpt", amount: 5 },
    ],
    outputs: [{ itemId: "item_activity_xiranite_hulu", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_1_TAG],
  },
  {
    id: "r_packaging_activity_xiranite_enr_hulu_from_activity_xiranite_enr_bottle_filled_liquid_plant_grass_2_and_activity_xiranite_enr_tool_basic",
    nameKey: "registry.recipe.r_packaging_activity_xiranite_enr_hulu_from_activity_xiranite_enr_bottle_filled_liquid_plant_grass_2_and_activity_xiranite_enr_tool_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_activity_xiranite_enr_bottle_filled_liquid_plant_grass_2", amount: 1 },
      { itemId: "item_activity_xiranite_enr_tool", amount: 1 },
    ],
    outputs: [{ itemId: "item_activity_xiranite_enr_hulu", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_1_TAG],
  },
  {
    id: "tools_proc_activity_xiranite_copper_tool_1",
    nameKey: "registry.recipe.tools_proc_activity_xiranite_copper_tool_1.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_cmpt", amount: 4 },
      { itemId: "item_xiranite_powder", amount: 1 },
    ],
    outputs: [{ itemId: "item_activity_copper_xiranite_tool", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "tools_proc_activity_xiranite_lung",
    nameKey: "registry.recipe.tools_proc_activity_xiranite_lung.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_activity_xiranite_box", amount: 5 },
      { itemId: "item_activity_copper_xiranite_tool", amount: 5 },
    ],
    outputs: [{ itemId: "item_activity_xiranite_lung", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "tools_proc_activity_copper_poly_tool_1",
    nameKey: "registry.recipe.tools_proc_activity_copper_poly_tool_1.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_activity_copper_poly_cmpt", amount: 1 },
      { itemId: "item_xiranite_enr_powder", amount: 1 },
    ],
    outputs: [{ itemId: "item_activity_copper_poly_tool", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "tools_proc_activity_xiranite_enr_lung",
    nameKey: "registry.recipe.tools_proc_activity_xiranite_enr_lung.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_activity_xiranite_enr_box", amount: 1 },
      { itemId: "item_activity_copper_poly_tool", amount: 1 },
    ],
    outputs: [{ itemId: "item_activity_xiranite_enr_lung", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "r_winder_equip_script_1_from_crystal_shell_and_quartz_glass_basic",
    nameKey: "registry.recipe.r_winder_equip_script_1_from_crystal_shell_and_quartz_glass_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_crystal_shell", amount: 5 },
      { itemId: "item_quartz_glass", amount: 5 },
    ],
    outputs: [{ itemId: "item_equip_script_1", amount: 1 }],
    machineId: "winder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_winder_equip_script_2_from_crystal_shell_and_iron_nugget_basic",
    nameKey: "registry.recipe.r_winder_equip_script_2_from_crystal_shell_and_iron_nugget_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_crystal_shell", amount: 10 },
      { itemId: "item_iron_nugget", amount: 10 },
    ],
    outputs: [{ itemId: "item_equip_script_2", amount: 1 }],
    machineId: "winder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_winder_equip_script_3_from_crystal_enr_and_quartz_enr_basic",
    nameKey: "registry.recipe.r_winder_equip_script_3_from_crystal_enr_and_quartz_enr_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_crystal_enr", amount: 10 },
      { itemId: "item_quartz_enr", amount: 10 },
    ],
    outputs: [{ itemId: "item_equip_script_3", amount: 1 }],
    machineId: "winder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_winder_equip_script_4_from_crystal_enr_and_xiranite_powder_basic",
    nameKey: "registry.recipe.r_winder_equip_script_4_from_crystal_enr_and_xiranite_powder_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_crystal_enr", amount: 10 },
      { itemId: "item_xiranite_powder", amount: 10 },
    ],
    outputs: [{ itemId: "item_equip_script_4", amount: 1 }],
    machineId: "winder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_winder_equip_script_4_2_from_copper_enr_cmpt_and_xiranite_enr_powder_basic",
    nameKey: "registry.recipe.r_winder_equip_script_4_2_from_copper_enr_cmpt_and_xiranite_enr_powder_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_copper_enr_cmpt", amount: 2 },
      { itemId: "item_xiranite_enr_powder", amount: 2 },
    ],
    outputs: [{ itemId: "item_equip_script_4_2", amount: 1 }],
    machineId: "winder_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_filling_bottled_food_1_from_glass_bottle_and_moss_powder_2_basic",
    nameKey: "registry.recipe.r_filling_bottled_food_1_from_glass_bottle_and_moss_powder_2_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_glass_bottle", amount: 5 },
      { itemId: "item_plant_moss_powder_2", amount: 5 },
    ],
    outputs: [{ itemId: "item_bottled_food_1", amount: 1 }],
    machineId: "filling_pd_mc_1",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_filling_bottled_food_2_from_iron_bottle_and_moss_powder_2_basic",
    nameKey: "registry.recipe.r_filling_bottled_food_2_from_iron_bottle_and_moss_powder_2_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_iron_bottle", amount: 10 },
      { itemId: "item_plant_moss_powder_2", amount: 10 },
    ],
    outputs: [{ itemId: "item_bottled_food_2", amount: 1 }],
    machineId: "filling_pd_mc_1",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_filling_bottled_food_3_from_iron_enr_bottle_and_moss_enr_powder_2_basic",
    nameKey: "registry.recipe.r_filling_bottled_food_3_from_iron_enr_bottle_and_moss_enr_powder_2_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 10 },
      { itemId: "item_plant_moss_enr_powder_2", amount: 10 },
    ],
    outputs: [{ itemId: "item_bottled_food_3", amount: 1 }],
    machineId: "filling_pd_mc_1",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_filling_bottled_rec_hp_1_from_glass_bottle_and_moss_powder_1_basic",
    nameKey: "registry.recipe.r_filling_bottled_rec_hp_1_from_glass_bottle_and_moss_powder_1_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_glass_bottle", amount: 5 },
      { itemId: "item_plant_moss_powder_1", amount: 5 },
    ],
    outputs: [{ itemId: "item_bottled_rec_hp_1", amount: 1 }],
    machineId: "filling_pd_mc_1",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_filling_bottled_rec_hp_2_from_iron_bottle_and_moss_powder_1_basic",
    nameKey: "registry.recipe.r_filling_bottled_rec_hp_2_from_iron_bottle_and_moss_powder_1_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_iron_bottle", amount: 10 },
      { itemId: "item_plant_moss_powder_1", amount: 10 },
    ],
    outputs: [{ itemId: "item_bottled_rec_hp_2", amount: 1 }],
    machineId: "filling_pd_mc_1",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_filling_bottled_rec_hp_3_from_iron_enr_bottle_and_moss_enr_powder_1_basic",
    nameKey: "registry.recipe.r_filling_bottled_rec_hp_3_from_iron_enr_bottle_and_moss_enr_powder_1_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 10 },
      { itemId: "item_plant_moss_enr_powder_1", amount: 10 },
    ],
    outputs: [{ itemId: "item_bottled_rec_hp_3", amount: 1 }],
    machineId: "filling_pd_mc_1",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_water_default",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_water_default.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_water", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_grass_1_default",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_grass_1_default.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_grass_2_default",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_grass_2_default.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_xiranite_default",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_xiranite_default.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_xiranite", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_water", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_xiranite", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_water", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_xiranite", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_water", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_xiranite", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_sewage", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_sewage", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_sewage", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_sewage", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_water", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_xiranite", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_sewage", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_water", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_xiranite", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_sewage", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_acid", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_copper", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_copper_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_acid", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_copper", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_copper_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_acid", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_copper", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_copper_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_glass_enr_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_glass_enr_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_acid", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_copper", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_copper_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_iron_enr_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_iron_enr_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_acid", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_copper", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_copper_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_acid", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_copper", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_copper_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_liquid_filling_copper_enr_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_filling_copper_enr_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    outputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["bottle_filling"],
  },
  {
    id: "r_filling_activity_xiranite_enr_bottle_grass_2_basic",
    nameKey: "registry.recipe.r_filling_activity_xiranite_enr_bottle_grass_2_basic.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_activity_xiranite_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 5 },
    ],
    outputs: [{ itemId: "item_activity_xiranite_enr_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_1_TAG],
  },
  {
    id: "r_dismantling_activity_xiranite_enr_bottle_grass_2_basic",
    nameKey: "registry.recipe.r_dismantling_activity_xiranite_enr_bottle_grass_2_basic.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_activity_xiranite_enr_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    outputs: [
      { itemId: "item_activity_xiranite_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 5 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle", ACTIVITY_LIMITED_FORMULA_1_TAG],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_water_default",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_water_default.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_water", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_grass_1_default",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_grass_1_default.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_grass_2_default",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_grass_2_default.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_xiranite_default",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_xiranite_default.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_xiranite", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_water", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_xiranite", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_water", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_xiranite", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_water", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_xiranite", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_sewage", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_sewage", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_sewage", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_sewage", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_water", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_xiranite", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_sewage", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_water_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_water_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_water", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_grass_1_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_grass_1_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_plant_grass_1", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_1", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_grass_2_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_grass_2_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_plant_grass_2", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_plant_grass_2", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_xiranite_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_xiranite_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_xiranite", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_sewage_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_sewage_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_sewage", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_xiranite_poly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_xiranite_poly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_xiranite_poly", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_xiranite_lowpoly_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_xiranite_lowpoly_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_xiranite_lowpoly", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_lowpoly", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_acid", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_copper", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_copper_enr", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    outputs: [
      { itemId: "item_iron_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_acid", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_copper", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_copper_enr", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    outputs: [
      { itemId: "item_glass_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_acid", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_copper", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_copper_enr", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_glass_enr_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_glass_enr_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_glass_enr_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    outputs: [
      { itemId: "item_glass_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_acid", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_copper", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_copper_enr", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_iron_enr_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_iron_enr_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    outputs: [
      { itemId: "item_iron_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_acid", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_copper", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_copper_enr", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    outputs: [
      { itemId: "item_copper_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_acid_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_acid_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_acid", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_copper_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_copper_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_copper", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_copper_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_copper_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_copper_enr", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_liquid_dismantling_copper_enr_bottle_xiranite_enr_hidden",
    nameKey: "registry.recipe.r_liquid_dismantling_copper_enr_bottle_xiranite_enr_hidden.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_bottle_filled_liquid_xiranite_enr", amount: 1 }],
    outputs: [
      { itemId: "item_copper_enr_bottle", amount: 1 },
      { itemId: "item_liquid_xiranite_enr", amount: 1 },
    ],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["liquid_bottle_dismantle"],
  },
  {
    id: "r_shaper_iron_bottle_from_iron_nugget_basic",
    nameKey: "registry.recipe.r_shaper_iron_bottle_from_iron_nugget_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_nugget", amount: 2 }],
    outputs: [{ itemId: "item_iron_bottle", amount: 1 }],
    machineId: "shaper_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_shaper_copper_bottle_from_copper_nugget_basic",
    nameKey: "registry.recipe.r_shaper_copper_bottle_from_copper_nugget_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_nugget", amount: 2 }],
    outputs: [{ itemId: "item_copper_bottle", amount: 1 }],
    machineId: "shaper_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_shaper_glass_bottle_from_quartz_glass_basic",
    nameKey: "registry.recipe.r_shaper_glass_bottle_from_quartz_glass_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_quartz_glass", amount: 2 }],
    outputs: [{ itemId: "item_glass_bottle", amount: 1 }],
    machineId: "shaper_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_shaper_iron_enr_bottle_from_iron_enr_basic",
    nameKey: "registry.recipe.r_shaper_iron_enr_bottle_from_iron_enr_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_iron_enr", amount: 2 }],
    outputs: [{ itemId: "item_iron_enr_bottle", amount: 1 }],
    machineId: "shaper_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_shaper_copper_enr_bottle_from_copper_enr_basic",
    nameKey: "registry.recipe.r_shaper_copper_enr_bottle_from_copper_enr_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr", amount: 2 }],
    outputs: [{ itemId: "item_copper_enr_bottle", amount: 1 }],
    machineId: "shaper_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_shaper_glass_enr_bottle_from_quartz_enr_basic",
    nameKey: "registry.recipe.r_shaper_glass_enr_bottle_from_quartz_enr_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_quartz_enr", amount: 2 }],
    outputs: [{ itemId: "item_glass_enr_bottle", amount: 1 }],
    machineId: "shaper_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_shaper_activity_xiranite_bottle_from_xiranite_powder_basic",
    nameKey: "registry.recipe.r_shaper_activity_xiranite_bottle_from_xiranite_powder_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_xiranite_powder", amount: 2 }],
    outputs: [{ itemId: "item_activity_xiranite_bottle", amount: 1 }],
    machineId: "shaper_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_1_TAG],
  },
  {
    id: "r_shaper_activity_xiranite_enr_bottle_from_xiranite_enr_powder_basic",
    nameKey: "registry.recipe.r_shaper_activity_xiranite_enr_bottle_from_xiranite_enr_powder_basic.name",
    durationSeconds: 20,
    inputs: [{ itemId: "item_xiranite_enr_powder", amount: 1 }],
    outputs: [{ itemId: "item_activity_xiranite_enr_bottle", amount: 2 }],
    machineId: "shaper_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_1_TAG],
  },
  // AI-REMOVED 2026-09-01:
  // Reason: 该项目自定义 ID 与 AKEData 原始配方 shaper_gas_copper_jar_1 重复，且不应作为独立配方注册。
  // Trigger: 用户要求删除错误配方，仅保留 AKEData ID。
  // Evidence: 两条记录的耗时、输入、输出和设备完全相同；塑形设备不能手选该配方，不存在蓝图配方引用迁移需求。
  // Replacement: 本文件下方 id 为 shaper_gas_copper_jar_1 的配方定义。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // {
  //   id: "r_shaper_gas_copper_jar",
  //   nameKey: "registry.recipe.shaper_gas_copper_jar_1.name",
  //   durationSeconds: 2,
  //   inputs: [
  //     { itemId: "item_copper_nugget", amount: 2 },
  //     { itemId: "item_gas_inert", amount: 1 },
  //   ],
  //   outputs: [{ itemId: "item_copper_jar", amount: 1 }],
  //   machineId: "shaper_1_gas",
  //   recipeType: "immediate-consume",
  //   tags: [],
  // },
  {
    id: "xiranite_oven_xiranite_powder_1",
    nameKey: "registry.recipe.xiranite_oven_xiranite_powder_1.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_carbon_enr", amount: 2 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_xiranite_powder", amount: 1 }],
    machineId: "xiranite_oven_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "xiranite_oven_xiranite_powder_2",
    nameKey: "registry.recipe.xiranite_oven_xiranite_powder_2.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_carbon_mtl", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_xiranite_powder", amount: 1 }],
    machineId: "xiranite_oven_1",
    recipeType: "immediate-consume",
    tags: [],
    requiredEnvironmentAnyOf: ["item_gas_inert"],
  },
  {
    id: "xiranite_oven_xiranite_enr_powder_1",
    nameKey: "registry.recipe.xiranite_oven_xiranite_enr_powder_1.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_xiranite_powder", amount: 10 },
      { itemId: "item_liquid_xiranite_poly", amount: 5 },
    ],
    outputs: [{ itemId: "item_xiranite_enr_powder", amount: 1 }],
    machineId: "xiranite_oven_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "xiranite_oven_muck_xiranite_1",
    nameKey: "registry.recipe.xiranite_oven_muck_xiranite_1.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_muck_feces_1", amount: 1 },
      { itemId: "item_liquid_xiranite", amount: 1 },
    ],
    outputs: [{ itemId: "item_muck_xiranite_1", amount: 1 }],
    machineId: "xiranite_oven_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_hydro_planter_grass_1_from_seed_1_and_water_basic",
    nameKey: "registry.recipe.r_hydro_planter_grass_1_from_seed_1_and_water_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_plant_grass_seed_1", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_plant_grass_1", amount: 2 }],
    machineId: "planter_1_liquid",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_hydro_planter_grass_2_from_seed_2_and_water_basic",
    nameKey: "registry.recipe.r_hydro_planter_grass_2_from_seed_2_and_water_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_plant_grass_seed_2", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_plant_grass_2", amount: 2 }],
    machineId: "planter_1_liquid",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_plant_grass_1_from_powder_and_water_basic",
    nameKey: "registry.recipe.r_mix_pool_liquid_plant_grass_1_from_powder_and_water_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_plant_grass_powder_1", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_plant_grass_1", amount: 1 }],
    machineId: "mix_pool_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_plant_grass_1_from_powder_and_water_basic_large",
    nameKey: "registry.recipe.r_mix_pool_liquid_plant_grass_1_from_powder_and_water_basic_large.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_plant_grass_powder_1", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_plant_grass_1", amount: 1 }],
    machineId: "mix_pool_2",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_plant_grass_2_from_powder_and_water_basic",
    nameKey: "registry.recipe.r_mix_pool_liquid_plant_grass_2_from_powder_and_water_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_plant_grass_powder_2", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_plant_grass_2", amount: 1 }],
    machineId: "mix_pool_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_plant_grass_2_from_powder_and_water_basic_large",
    nameKey: "registry.recipe.r_mix_pool_liquid_plant_grass_2_from_powder_and_water_basic_large.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_plant_grass_powder_2", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_plant_grass_2", amount: 1 }],
    machineId: "mix_pool_2",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_xiranite_from_xiranite_powder_and_water_basic",
    nameKey: "registry.recipe.r_mix_pool_liquid_xiranite_from_xiranite_powder_and_water_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_xiranite_powder", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_xiranite", amount: 1 }],
    machineId: "mix_pool_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_xiranite_from_xiranite_powder_and_water_basic_large",
    nameKey: "registry.recipe.r_mix_pool_liquid_xiranite_from_xiranite_powder_and_water_basic_large.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_xiranite_powder", amount: 1 },
      { itemId: "item_liquid_water", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_xiranite", amount: 1 }],
    machineId: "mix_pool_2",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_xiranite_enr_from_xiranite_enr_powder_and_acid_basic",
    nameKey: "registry.recipe.r_mix_pool_liquid_xiranite_enr_from_xiranite_enr_powder_and_acid_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_xiranite_enr_powder", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_xiranite_enr", amount: 1 }],
    machineId: "mix_pool_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_xiranite_enr_from_xiranite_enr_powder_and_acid_basic_large",
    nameKey: "registry.recipe.r_mix_pool_liquid_xiranite_enr_from_xiranite_enr_powder_and_acid_basic_large.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_xiranite_enr_powder", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_xiranite_enr", amount: 1 }],
    machineId: "mix_pool_2",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_copper_from_copper_powder_and_acid_basic",
    nameKey: "registry.recipe.r_mix_pool_liquid_copper_from_copper_powder_and_acid_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_powder", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_copper", amount: 1 }],
    machineId: "mix_pool_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_liquid_copper_from_copper_powder_and_acid_basic_large",
    nameKey: "registry.recipe.r_mix_pool_liquid_copper_from_copper_powder_and_acid_basic_large.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_copper_powder", amount: 1 },
      { itemId: "item_liquid_acid", amount: 1 },
    ],
    outputs: [{ itemId: "item_liquid_copper", amount: 1 }],
    machineId: "mix_pool_2",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_copper_enr_from_liquid_copper_enr_and_iron_powder_basic",
    nameKey: "registry.recipe.r_mix_pool_copper_enr_from_liquid_copper_enr_and_iron_powder_basic.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_liquid_copper_enr", amount: 2 },
      { itemId: "item_iron_powder", amount: 1 },
    ],
    outputs: [
      { itemId: "item_copper_enr", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    machineId: "mix_pool_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_mix_pool_copper_enr_from_liquid_copper_enr_and_iron_powder_basic_large",
    nameKey: "registry.recipe.r_mix_pool_copper_enr_from_liquid_copper_enr_and_iron_powder_basic_large.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_liquid_copper_enr", amount: 2 },
      { itemId: "item_iron_powder", amount: 1 },
    ],
    outputs: [
      { itemId: "item_copper_enr", amount: 1 },
      { itemId: "item_liquid_sewage", amount: 1 },
    ],
    machineId: "mix_pool_2",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_liquid_purifier_water_and_xiranite_poly_from_xiranite_lowpoly_basic",
    nameKey: "registry.recipe.r_liquid_purifier_water_and_xiranite_poly_from_xiranite_lowpoly_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_xiranite_lowpoly", amount: 4 }],
    outputs: [
      { itemId: "item_liquid_water", amount: 1 },
      { itemId: "item_liquid_xiranite_poly", amount: 1 },
    ],
    machineId: "liquid_purifier_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_liquid_purifier_acid_and_copper_enr_from_copper_basic",
    nameKey: "registry.recipe.r_liquid_purifier_acid_and_copper_enr_from_copper_basic.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_copper", amount: 4 }],
    outputs: [
      { itemId: "item_liquid_acid", amount: 1 },
      { itemId: "item_liquid_copper_enr", amount: 1 },
    ],
    machineId: "liquid_purifier_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  // =========================================================================
  // 给水器倾倒配方 — 物品直接消失
  // =========================================================================
  {
    id: "r_dumper_void_liquid_acid_basic",
    nameKey: "registry.recipe.r_dumper_void_liquid_acid_basic.name",
    durationSeconds: 0.5,
    inputs: [{ itemId: "item_liquid_acid", amount: 1 }],
    outputs: [],
    machineId: "dumper_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  {
    id: "r_dumper_void_liquid_water_basic",
    nameKey: "registry.recipe.r_dumper_void_liquid_water_basic.name",
    durationSeconds: 0.5,
    inputs: [{ itemId: "item_liquid_water", amount: 1 }],
    outputs: [],
    machineId: "dumper_1",
    recipeType: "immediate-consume",
    tags: [],
  },
  // =========================================================================
  // 暗管入口销毁配方 — 默认销毁进入槽位的任意流体（液体或气体）
  // =========================================================================
  // AI-CORRECTION 2026-08-19: 下列销毁配方已退出；暗管入口未直连时统一提交当前运行架构的仓库。
  // AI-REMOVED 2026-08-19:
  // Reason: 暗管入口不再具有销毁语义，保留配方会让 Registry 继续暴露不可达且误导的运行能力。
  // Trigger: 用户明确要求单基地提交单基地仓库、多基地提交区域仓库，并抛弃销毁机制。
  // Evidence: 两种入口的两个 SimulationMode 均选择 warehouse-sink-when-unlinked behavior。
  // Replacement: src/registry/entity-definition.ts 中 udpipe_loader_1/2 的模式配置。
  // Risk: 旧文档若保存了这些隐藏 recipe ID，编译时会忽略不存在的配方选择。
  // Human Review: Required
  //
  // Original code:
  // {
  //   id: "r_udpipe_loader_void_fluid_any_internal",
  //   nameKey: "registry.recipe.r_udpipe_loader_void_fluid_any_internal.name",
  //   durationSeconds: 0.5,
  //   inputs: [{ itemId: FLUID_DOMAIN_RECIPE_ITEM_ID, amount: 1 }],
  //   outputs: [],
  //   machineId: "udpipe_loader_1",
  //   recipeType: "immediate-consume",
  //   tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  // },
  // {
  //   id: "r_udpipe_loader_multi_void_fluid_any_internal",
  //   nameKey: "registry.recipe.r_udpipe_loader_multi_void_fluid_any_internal.name",
  //   durationSeconds: 0.5,
  //   inputs: [{ itemId: FLUID_DOMAIN_RECIPE_ITEM_ID, amount: 1 }],
  //   outputs: [],
  //   machineId: "udpipe_loader_2",
  //   recipeType: "immediate-consume",
  //   tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  // },
  {
    id: "r_udpipe_unloader_transport_fluid_any_internal",
    nameKey: "registry.recipe.r_udpipe_unloader_transport_fluid_any_internal.name",
    durationSeconds: 1,
    inputs: [{ itemId: RecipeItemDomainId.Fluid, amount: 1 }],
    outputs: [{ itemId: "same-as-input", amount: 1 }],
    machineId: "udpipe_unloader_1",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
  {
    id: "r_udpipe_unloader_multi_transport_fluid_any_internal",
    nameKey: "registry.recipe.r_udpipe_unloader_multi_transport_fluid_any_internal.name",
    durationSeconds: 1,
    inputs: [{ itemId: RecipeItemDomainId.Fluid, amount: 1 }],
    outputs: [{ itemId: "same-as-input", amount: 1 }],
    machineId: "udpipe_unloader_2",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
  // =========================================================================
  // 作弊无限设备销毁配方 — 按设备物品域销毁任意输入
  // =========================================================================
  {
    id: "r_cheat_infinite_solid_void_any_internal",
    nameKey: "registry.recipe.r_cheat_infinite_solid_void_any_internal.name",
    durationSeconds: 0.5,
    inputs: [{ itemId: RecipeItemDomainId.Solid, amount: 1 }],
    outputs: [],
    machineId: "cheat_infinite_solid",
    recipeType: "immediate-consume",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
  {
    id: "r_cheat_infinite_liquid_void_any_internal",
    nameKey: "registry.recipe.r_cheat_infinite_liquid_void_any_internal.name",
    durationSeconds: 0.5,
    inputs: [{ itemId: RecipeItemDomainId.Liquid, amount: 1 }],
    outputs: [],
    machineId: "cheat_infinite_liquid",
    recipeType: "immediate-consume",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
  {
    id: "r_cheat_infinite_gas_void_any_internal",
    nameKey: "registry.recipe.r_cheat_infinite_gas_void_any_internal.name",
    durationSeconds: 0.5,
    inputs: [{ itemId: RecipeItemDomainId.Gas, amount: 1 }],
    outputs: [],
    machineId: "cheat_infinite_gas",
    recipeType: "immediate-consume",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },

  // =========================================================================
  // 自然资源采集配方 — 无限产出
  // AI-CORRECTION 2026-06-15: 抽水泵已改为 warehouse link 模式，当前不使用 recipe channel。
  // 这两个配方保留不删，供未来可能切换回 recipe 模式或作为参考定义。
  // machineId 仍指向 item_port_water_pump_1，但该设备当前 recipeChannels 为空。
  // AI-CORRECTION 2026-08-19: 上述 warehouse link 状态已结束；四条配方现由抽水泵/气体收集泵的手选 default channel 直接执行。
  // =========================================================================
  {
    id: "r_pump_water_basic",
    nameKey: "registry.recipe.r_pump_water_basic.name",
    durationSeconds: 1,
    inputs: [],
    outputs: [{ itemId: "item_liquid_water", amount: 1 }],
    machineId: "water_pump_1",
    recipeType: "immediate-consume",
    tags: ["自然资源采集"],
  },
  {
    id: "r_pump_acid_basic",
    nameKey: "registry.recipe.r_pump_acid_basic.name",
    durationSeconds: 1,
    inputs: [],
    outputs: [{ itemId: "item_liquid_acid", amount: 1 }],
    machineId: "water_pump_1",
    recipeType: "immediate-consume",
    tags: ["自然资源采集"],
  },
  {
    id: "r_gas_collector_inert_basic",
    nameKey: "registry.recipe.r_gas_collector_inert_basic.name",
    durationSeconds: 3,
    inputs: [],
    outputs: [{ itemId: "item_gas_inert", amount: 1 }],
    machineId: "gas_pump_1",
    recipeType: "immediate-consume",
    tags: ["自然资源采集"],
  },
  {
    id: "r_gas_collector_xiranite_basic",
    nameKey: "registry.recipe.r_gas_collector_xiranite_basic.name",
    durationSeconds: 3,
    inputs: [],
    outputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    machineId: "gas_pump_1",
    recipeType: "immediate-consume",
    tags: ["自然资源采集"],
  },
  // =========================================================================
  // 设备运行消耗配方 — 五个 consumption channel 共用真实容量 5 缓存
  // =========================================================================
  {
    id: "r_transmuter_1_gastrans_xiranite_consumption_internal",
    nameKey: "registry.recipe.internal_device_consumption.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_liquid_xiranite", amount: 1 }],
    outputs: [],
    machineId: "transmuter_1_gastrans",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG, CONSUMPTION_RECIPE_TAG],
  },
  {
    id: "r_transmuter_1_liquidtrans_xiranite_consumption_internal",
    nameKey: "registry.recipe.internal_device_consumption.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_liquid_xiranite", amount: 1 }],
    outputs: [],
    machineId: "transmuter_1_liquidtrans",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG, CONSUMPTION_RECIPE_TAG],
  },
  {
    id: "r_transmuter_2_gastrans_xiranite_consumption_internal",
    nameKey: "registry.recipe.internal_device_consumption.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    outputs: [],
    machineId: "transmuter_2_gastrans",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG, CONSUMPTION_RECIPE_TAG],
  },
  {
    id: "r_transmuter_2_solidtrans_xiranite_consumption_internal",
    nameKey: "registry.recipe.internal_device_consumption.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    outputs: [],
    machineId: "transmuter_2_solidtrans",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG, CONSUMPTION_RECIPE_TAG],
  },
  {
    id: "r_gas_diffuser_inert_gas_environment_basic",
    nameKey: "registry.recipe.r_gas_diffuser_inert_gas_environment_basic.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_inert", amount: 1 }],
    outputs: [],
    machineId: "vaporizer_1",
    recipeType: "reserved-item",
    tags: [CONSUMPTION_RECIPE_TAG],
    environmentOutput: {
      itemId: "item_gas_inert",
      rangeId: "gas",
    },
  },
  {
    id: "r_gas_diffuser_water_gas_environment_basic",
    nameKey: "registry.recipe.r_gas_diffuser_water_gas_environment_basic.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_water", amount: 1 }],
    outputs: [],
    machineId: "vaporizer_1",
    recipeType: "reserved-item",
    tags: [CONSUMPTION_RECIPE_TAG],
    environmentOutput: {
      itemId: "item_gas_water",
      rangeId: "gas",
    },
  },
  {
    id: "r_gas_diffuser_acid_gas_environment_basic",
    nameKey: "registry.recipe.r_gas_diffuser_acid_gas_environment_basic.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_acid", amount: 1 }],
    outputs: [],
    machineId: "vaporizer_1",
    recipeType: "reserved-item",
    tags: [CONSUMPTION_RECIPE_TAG],
    environmentOutput: {
      itemId: "item_gas_acid",
      rangeId: "gas",
    },
  },
  {
    id: "r_gas_diffuser_xiranite_gas_environment_basic",
    nameKey: "registry.recipe.r_gas_diffuser_xiranite_gas_environment_basic.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    outputs: [],
    machineId: "vaporizer_1",
    recipeType: "reserved-item",
    tags: [CONSUMPTION_RECIPE_TAG],
    environmentOutput: {
      itemId: "item_gas_xiranite",
      rangeId: "gas",
    },
  },
  {
    id: "r_miner_originium_ore_basic",
    nameKey: "registry.recipe.r_miner_originium_ore_basic.name",
    durationSeconds: 3,
    inputs: [],
    outputs: [{ itemId: "item_originium_ore", amount: 1 }],
    machineId: "miner_2",
    recipeType: "immediate-consume",
    tags: ["自然资源采集"],
  },
  {
    id: "r_miner_quartz_sand_basic",
    nameKey: "registry.recipe.r_miner_quartz_sand_basic.name",
    durationSeconds: 3,
    inputs: [],
    outputs: [{ itemId: "item_quartz_sand", amount: 1 }],
    machineId: "miner_2",
    recipeType: "immediate-consume",
    tags: ["自然资源采集"],
  },
  {
    id: "r_miner_iron_ore_basic",
    nameKey: "registry.recipe.r_miner_iron_ore_basic.name",
    durationSeconds: 3,
    inputs: [],
    outputs: [{ itemId: "item_iron_ore", amount: 1 }],
    machineId: "miner_3",
    recipeType: "immediate-consume",
    tags: ["自然资源采集"],
  },
  {
    id: "r_miner_copper_ore_basic",
    nameKey: "registry.recipe.r_miner_copper_ore_basic.name",
    durationSeconds: 3,
    // AI-REMOVED 2026-07-22:
    // Reason: 水驱矿机采矿配方刻意不消耗水，防止产线规划中错误地将采矿用水计入水消耗统计。
    // Trigger: 用户需求 — 产线规划中采矿用水被错误计入常规生产消耗。
    // Evidence: 水驱矿机在游戏中实际消耗水，但产线规划工具不应将此视为常规生产消耗。
    // Replacement: None（inputs 改为空数组）
    // Risk: Low（仅影响产线规划计算，不影响实际游戏数据呈现）
    // Human Review: Not Required
    //
    // Original code:
    // inputs: [{ itemId: "item_liquid_water", amount: 1 }],
    // AI-CORRECTION 2026-09-01:
    // 按用户确认恢复解包数据中的每轮清水消耗；产线规划仅在求解输入层精确忽略该配方的清水，registry、模块配平与工序图继续保留真实输入。
    inputs: [{ itemId: "item_liquid_water", amount: 1 }],
    outputs: [{ itemId: "item_copper_ore", amount: 1 }],
    machineId: "miner_4",
    recipeType: "immediate-consume",
    tags: ["自然资源采集"],
  },
  {
    id: "r_power_gen_originium_ore",
    nameKey: "registry.recipe.r_power_gen_originium_ore.name",
    durationSeconds: 8,
    inputs: [{ itemId: "item_originium_ore", amount: 1 }],
    outputs: [],
    machineId: "power_sta_1",
    recipeType: "immediate-consume",
    tags: [],
    powerOutput: 50,
  },
  {
    id: "r_power_gen_battery_1",
    nameKey: "registry.recipe.r_power_gen_battery_1.name",
    durationSeconds: 40,
    inputs: [{ itemId: "item_proc_battery_1", amount: 1 }],
    outputs: [],
    machineId: "power_sta_1",
    recipeType: "immediate-consume",
    tags: [],
    powerOutput: 220,
  },
  {
    id: "r_power_gen_battery_2",
    nameKey: "registry.recipe.r_power_gen_battery_2.name",
    durationSeconds: 40,
    inputs: [{ itemId: "item_proc_battery_2", amount: 1 }],
    outputs: [],
    machineId: "power_sta_1",
    recipeType: "immediate-consume",
    tags: [],
    powerOutput: 420,
  },
  {
    id: "r_power_gen_battery_3",
    nameKey: "registry.recipe.r_power_gen_battery_3.name",
    durationSeconds: 40,
    inputs: [{ itemId: "item_proc_battery_3", amount: 1 }],
    outputs: [],
    machineId: "power_sta_1",
    recipeType: "immediate-consume",
    tags: [],
    powerOutput: 1100,
  },
  {
    id: "r_power_gen_battery_4",
    nameKey: "registry.recipe.r_power_gen_battery_4.name",
    durationSeconds: 40,
    inputs: [{ itemId: "item_proc_battery_4", amount: 1 }],
    outputs: [],
    machineId: "power_sta_1",
    recipeType: "immediate-consume",
    tags: [],
    powerOutput: 1600,
  },
  {
    id: "r_power_gen_battery_5",
    nameKey: "registry.recipe.r_power_gen_battery_5.name",
    durationSeconds: 40,
    inputs: [{ itemId: "item_proc_battery_5", amount: 1 }],
    outputs: [],
    machineId: "power_sta_1",
    recipeType: "immediate-consume",
    tags: [],
    powerOutput: 3200,
  },
  {
    id: "r_power_gen_battery_6",
    nameKey: "registry.item.item_proc_battery_6.name",
    // AKEData 1.7.2@12190603-5 中燃料持续 40 轮，热能池每轮 1000 ms。
    durationSeconds: 40,
    inputs: [{ itemId: "item_proc_battery_6", amount: 1 }],
    outputs: [],
    machineId: "power_sta_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
    powerOutput: 6400,
  },
  {
    id: "r_warehouse_submit",
    nameKey: "registry.recipe.r_warehouse_submit.name",
    durationSeconds: 10,
    inputs: [],
    outputs: [],
    machineId: "storager_1",
    recipeType: "reserved-item",
    tags: ["ToolboxHidden"],
  },
  {
    id: "component_copper_enr2_cmpt_1",
    nameKey: "registry.recipe.component_copper_enr2_cmpt_1.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_copper_enr2", amount: 5 }],
    outputs: [{ itemId: "item_copper_enr2_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "dismantler_copperjar_gas_acid_1",
    nameKey: "registry.recipe.dismantler_copperjar_gas_acid_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gasjar_copper_gas_acid", amount: 1 }],
    outputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_acid", amount: 1 }],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "liquid_bottle_dismantle"],
  },
  {
    id: "dismantler_copperjar_gas_copper_1",
    nameKey: "registry.recipe.dismantler_copperjar_gas_copper_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gasjar_copper_gas_copper", amount: 1 }],
    outputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_copper", amount: 1 }],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "liquid_bottle_dismantle"],
  },
  {
    id: "dismantler_copperjar_gas_copper_enr2_1",
    nameKey: "registry.recipe.dismantler_copperjar_gas_copper_enr2_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gasjar_copper_gas_copper_enr2", amount: 1 }],
    outputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_copper_enr2", amount: 1 }],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "liquid_bottle_dismantle"],
  },
  {
    id: "dismantler_copperjar_gas_copper_enr_1",
    nameKey: "registry.recipe.dismantler_copperjar_gas_copper_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gasjar_copper_gas_copper_enr", amount: 1 }],
    outputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_copper_enr", amount: 1 }],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "liquid_bottle_dismantle"],
  },
  {
    id: "dismantler_copperjar_gas_inert_1",
    nameKey: "registry.recipe.dismantler_copperjar_gas_inert_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gasjar_copper_gas_inert", amount: 1 }],
    outputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_inert", amount: 1 }],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "liquid_bottle_dismantle"],
  },
  {
    id: "dismantler_copperjar_gas_water_1",
    nameKey: "registry.recipe.dismantler_copperjar_gas_water_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gasjar_copper_gas_water", amount: 1 }],
    outputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_water", amount: 1 }],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "liquid_bottle_dismantle"],
  },
  {
    id: "dismantler_copperjar_gas_xiranite_1",
    nameKey: "registry.recipe.dismantler_copperjar_gas_xiranite_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gasjar_copper_gas_xiranite", amount: 1 }],
    outputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_xiranite", amount: 1 }],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "liquid_bottle_dismantle"],
  },
  {
    id: "dismantler_copperjar_gas_xiranite_enr_1",
    nameKey: "registry.recipe.dismantler_copperjar_gas_xiranite_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gasjar_copper_gas_xiranite_enr", amount: 1 }],
    outputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_xiranite_enr", amount: 1 }],
    machineId: "dismantler_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "liquid_bottle_dismantle"],
  },
  {
    id: "filling_copperjar_copper_enr2_1",
    nameKey: "registry.recipe.filling_copperjar_copper_enr2_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_copper_enr2", amount: 1 }],
    outputs: [{ itemId: "item_gasjar_copper_gas_copper_enr2", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "bottle_filling"],
  },
  {
    id: "filling_copperjar_gas_acid_1",
    nameKey: "registry.recipe.filling_copperjar_gas_acid_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_acid", amount: 1 }],
    outputs: [{ itemId: "item_gasjar_copper_gas_acid", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "bottle_filling"],
  },
  {
    id: "filling_copperjar_gas_copper_1",
    nameKey: "registry.recipe.filling_copperjar_gas_copper_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_copper", amount: 1 }],
    outputs: [{ itemId: "item_gasjar_copper_gas_copper", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "bottle_filling"],
  },
  {
    id: "filling_copperjar_gas_copper_enr_1",
    nameKey: "registry.recipe.filling_copperjar_gas_copper_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_copper_enr", amount: 1 }],
    outputs: [{ itemId: "item_gasjar_copper_gas_copper_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "bottle_filling"],
  },
  {
    id: "filling_copperjar_gas_inert_1",
    nameKey: "registry.recipe.filling_copperjar_gas_inert_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_inert", amount: 1 }],
    outputs: [{ itemId: "item_gasjar_copper_gas_inert", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "bottle_filling"],
  },
  {
    id: "filling_copperjar_gas_water_1",
    nameKey: "registry.recipe.filling_copperjar_gas_water_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_water", amount: 1 }],
    outputs: [{ itemId: "item_gasjar_copper_gas_water", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "bottle_filling"],
  },
  {
    id: "filling_copperjar_gas_xiranite_1",
    nameKey: "registry.recipe.filling_copperjar_gas_xiranite_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_xiranite", amount: 1 }],
    outputs: [{ itemId: "item_gasjar_copper_gas_xiranite", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "bottle_filling"],
  },
  {
    id: "filling_copperjar_gas_xiranite_enr_1",
    nameKey: "registry.recipe.filling_copperjar_gas_xiranite_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_gas_xiranite_enr", amount: 1 }],
    outputs: [{ itemId: "item_gasjar_copper_gas_xiranite_enr", amount: 1 }],
    machineId: "filling_pd_mc_1_liquid",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4", "bottle_filling"],
  },
  {
    id: "furnance_carbon_material_4",
    nameKey: "registry.recipe.furnance_carbon_material_4.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_tundra_wood", amount: 1 }],
    outputs: [{ itemId: "item_carbon_mtl", amount: 1 }],
    machineId: "furnance_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "gas_reactor_gas_copper_enr2_1",
    nameKey: "registry.recipe.gas_reactor_gas_copper_enr2_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper_enr", amount: 2 }, { itemId: "item_gas_xiranite", amount: 1 }],
    outputs: [{ itemId: "item_gas_copper_enr2", amount: 1 }],
    machineId: "gas_reactor_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
    requiredEnvironmentAnyOf: ["item_gas_acid"],
  },
  {
    id: "gas_reactor_activity_copper_poly_gas_1",
    nameKey: "registry.recipe.gas_reactor_activity_copper_poly_gas_1.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_gas_copper", amount: 2 },
      { itemId: "item_gas_xiranite", amount: 1 },
    ],
    outputs: [{ itemId: "item_activity_copper_poly_gas", amount: 1 }],
    machineId: "gas_reactor_1",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
    requiredEnvironmentAnyOf: ["item_gas_inert"],
  },
  {
    id: "liquid_purifier_gas_copper_enr_1",
    nameKey: "registry.recipe.liquid_purifier_gas_copper_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper", amount: 2 }, { itemId: "item_filter_core", amount: 2 }],
    outputs: [{ itemId: "item_gas_copper_enr", amount: 2 }],
    machineId: "liquid_purifier_1_gas",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_purifier_gas_copper_enr_2",
    nameKey: "registry.recipe.liquid_purifier_gas_copper_enr_2.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper", amount: 2 }, { itemId: "item_filter_core", amount: 1 }],
    outputs: [{ itemId: "item_gas_copper_enr", amount: 2 }],
    machineId: "liquid_purifier_1_gas",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
    requiredEnvironmentAnyOf: ["item_gas_inert"],
  },
  {
    id: "liquid_purifier_gas_xiranite_enr_1",
    nameKey: "registry.recipe.liquid_purifier_gas_xiranite_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_xiranite", amount: 2 }, { itemId: "item_filter_core", amount: 2 }],
    outputs: [{ itemId: "item_gas_xiranite_enr", amount: 1 }],
    machineId: "liquid_purifier_1_gas",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_purifier_gas_xiranite_enr_2",
    nameKey: "registry.recipe.liquid_purifier_gas_xiranite_enr_2.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_xiranite", amount: 2 }, { itemId: "item_filter_core", amount: 1 }],
    outputs: [{ itemId: "item_gas_xiranite_enr", amount: 1 }],
    machineId: "liquid_purifier_1_gas",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
    requiredEnvironmentAnyOf: ["item_gas_inert"],
  },
  {
    id: "seedcollector_plant_sp_1",
    nameKey: "registry.recipe.seedcollector_plant_sp_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_sp_1", amount: 1 }],
    outputs: [{ itemId: "item_plant_sp_seed_1", amount: 2 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "seedcollector_plant_sp_2",
    nameKey: "registry.recipe.seedcollector_plant_sp_2.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_sp_2", amount: 1 }],
    outputs: [{ itemId: "item_plant_sp_seed_2", amount: 2 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "seedcollector_plant_sp_3",
    nameKey: "registry.recipe.seedcollector_plant_sp_3.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_sp_3", amount: 1 }],
    outputs: [{ itemId: "item_plant_sp_seed_3", amount: 2 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "seedcollector_plant_sp_4",
    nameKey: "registry.recipe.seedcollector_plant_sp_4.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_plant_sp_4", amount: 1 }],
    outputs: [{ itemId: "item_plant_sp_seed_4", amount: 2 }],
    machineId: "seedcol_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "shaper_gas_copper_jar_1",
    nameKey: "registry.recipe.shaper_gas_copper_jar_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_nugget", amount: 2 }, { itemId: "item_gas_inert", amount: 1 }],
    outputs: [{ itemId: "item_copper_jar", amount: 1 }],
    machineId: "shaper_1_gas",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "tools_proc_filter_core_2",
    nameKey: "registry.recipe.tools_proc_filter_core_2.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_jar", amount: 1 }, { itemId: "item_xiranite_powder", amount: 1 }],
    outputs: [{ itemId: "item_filter_core", amount: 2 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_gas_gas_acid_1",
    nameKey: "registry.recipe.liquid_transmuter_1_gas_gas_acid_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_acid", amount: 1 }],
    outputs: [{ itemId: "item_gas_acid", amount: 1 }],
    machineId: "transmuter_1_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_gas_gas_copper_1",
    nameKey: "registry.recipe.liquid_transmuter_1_gas_gas_copper_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_copper", amount: 2 }],
    outputs: [{ itemId: "item_gas_copper", amount: 1 }],
    machineId: "transmuter_1_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_gas_gas_copper_enr_1",
    nameKey: "registry.recipe.liquid_transmuter_1_gas_gas_copper_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_copper_enr", amount: 1 }],
    outputs: [{ itemId: "item_gas_copper_enr", amount: 1 }],
    machineId: "transmuter_1_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_gas_gas_water_1",
    nameKey: "registry.recipe.liquid_transmuter_1_gas_gas_water_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_water", amount: 1 }],
    outputs: [{ itemId: "item_gas_water", amount: 1 }],
    machineId: "transmuter_1_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_gas_gas_xiranite_1",
    nameKey: "registry.recipe.liquid_transmuter_1_gas_gas_xiranite_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_liquid_xiranite", amount: 1 }],
    outputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    machineId: "transmuter_1_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_gas_gas_xiranite_enr_1",
    nameKey: "registry.recipe.liquid_transmuter_1_gas_gas_xiranite_enr_1.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_liquid_xiranite_enr", amount: 2 }],
    outputs: [{ itemId: "item_gas_xiranite_enr", amount: 5 }],
    machineId: "transmuter_1_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_liquid_liquid_acid_1",
    nameKey: "registry.recipe.liquid_transmuter_1_liquid_liquid_acid_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_acid", amount: 1 }],
    outputs: [{ itemId: "item_liquid_acid", amount: 1 }],
    machineId: "transmuter_1_liquidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_liquid_liquid_copper_1",
    nameKey: "registry.recipe.liquid_transmuter_1_liquid_liquid_copper_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper", amount: 1 }],
    outputs: [{ itemId: "item_liquid_copper", amount: 2 }],
    machineId: "transmuter_1_liquidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_liquid_liquid_copper_enr_1",
    nameKey: "registry.recipe.liquid_transmuter_1_liquid_liquid_copper_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper_enr", amount: 1 }],
    outputs: [{ itemId: "item_liquid_copper_enr", amount: 1 }],
    machineId: "transmuter_1_liquidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_liquid_liquid_water_1",
    nameKey: "registry.recipe.liquid_transmuter_1_liquid_liquid_water_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_water", amount: 1 }],
    outputs: [{ itemId: "item_liquid_water", amount: 1 }],
    machineId: "transmuter_1_liquidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_liquid_liquid_xiranite_1",
    nameKey: "registry.recipe.liquid_transmuter_1_liquid_liquid_xiranite_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    outputs: [{ itemId: "item_liquid_xiranite", amount: 1 }],
    machineId: "transmuter_1_liquidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_1_liquid_liquid_xiranite_enr_1",
    nameKey: "registry.recipe.liquid_transmuter_1_liquid_liquid_xiranite_enr_1.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_xiranite_enr", amount: 5 }],
    outputs: [{ itemId: "item_liquid_xiranite_enr", amount: 2 }],
    machineId: "transmuter_1_liquidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_gas_gas_copper_1",
    nameKey: "registry.recipe.liquid_transmuter_2_gas_gas_copper_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_nugget", amount: 2 }],
    outputs: [{ itemId: "item_gas_copper", amount: 1 }],
    machineId: "transmuter_2_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_gas_gas_copper_enr2_1",
    nameKey: "registry.recipe.liquid_transmuter_2_gas_gas_copper_enr2_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr2", amount: 1 }],
    outputs: [{ itemId: "item_gas_copper_enr2", amount: 1 }],
    machineId: "transmuter_2_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_gas_gas_copper_enr_1",
    nameKey: "registry.recipe.liquid_transmuter_2_gas_gas_copper_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr", amount: 1 }],
    outputs: [{ itemId: "item_gas_copper_enr", amount: 2 }],
    machineId: "transmuter_2_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_activity_copper_poly_gas_1",
    nameKey: "registry.recipe.liquid_transmuter_2_activity_copper_poly_gas_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_activity_copper_poly", amount: 1 }],
    outputs: [{ itemId: "item_activity_copper_poly_gas", amount: 1 }],
    machineId: "transmuter_2_gastrans",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "liquid_transmuter_2_gas_gas_xiranite_1",
    nameKey: "registry.recipe.liquid_transmuter_2_gas_gas_xiranite_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_xiranite_powder", amount: 1 }],
    outputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    machineId: "transmuter_2_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_gas_gas_xiranite_enr_1",
    nameKey: "registry.recipe.liquid_transmuter_2_gas_gas_xiranite_enr_1.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_xiranite_enr_powder", amount: 2 }],
    outputs: [{ itemId: "item_gas_xiranite_enr", amount: 5 }],
    machineId: "transmuter_2_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_solid_copper_enr2_1",
    nameKey: "registry.recipe.liquid_transmuter_2_solid_copper_enr2_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper_enr2", amount: 1 }],
    outputs: [{ itemId: "item_copper_enr2", amount: 1 }],
    machineId: "transmuter_2_solidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_activity_copper_poly_1",
    nameKey: "registry.recipe.liquid_transmuter_2_activity_copper_poly_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_activity_copper_poly_gas", amount: 1 }],
    outputs: [{ itemId: "item_activity_copper_poly", amount: 1 }],
    machineId: "transmuter_2_solidtrans",
    recipeType: "immediate-consume",
    tags: [ACTIVITY_LIMITED_FORMULA_2_TAG],
  },
  {
    id: "liquid_transmuter_2_solid_copper_enr_1",
    nameKey: "registry.recipe.liquid_transmuter_2_solid_copper_enr_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper_enr", amount: 2 }],
    outputs: [{ itemId: "item_copper_enr", amount: 1 }],
    machineId: "transmuter_2_solidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_solid_copper_nugget_1",
    nameKey: "registry.recipe.liquid_transmuter_2_solid_copper_nugget_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper", amount: 1 }],
    outputs: [{ itemId: "item_copper_nugget", amount: 2 }],
    machineId: "transmuter_2_solidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_solid_xiranite_powder_1",
    nameKey: "registry.recipe.liquid_transmuter_2_solid_xiranite_powder_1.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    outputs: [{ itemId: "item_xiranite_powder", amount: 1 }],
    machineId: "transmuter_2_solidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "liquid_transmuter_2_solid_xiranite_enr_powder_1",
    nameKey: "registry.recipe.liquid_transmuter_2_solid_xiranite_enr_powder_1.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_xiranite_enr", amount: 5 }],
    outputs: [{ itemId: "item_xiranite_enr_powder", amount: 2 }],
    machineId: "transmuter_2_solidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },
  {
    id: "winder_equip_script_4_3",
    nameKey: "registry.recipe.winder_equip_script_4_3.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_copper_enr2_cmpt", amount: 1 }, { itemId: "item_xiranite_enr_powder", amount: 2 }],
    outputs: [{ itemId: "item_equip_script_4_3", amount: 1 }],
    machineId: "winder_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.4"],
  },

  // AKEData 1.6.3@11010254-4：制造配方使用原始稳定 ID，沿用现有设备与缓存。
  {
    "id": "filling_bottled_drink_10_1",
    "nameKey": "registry.item.item_inn_drink_10.name",
    "durationSeconds": 10,
    "inputs": [
      {
        "itemId": "item_iron_bottle",
        "amount": 1
      },
      {
        "itemId": "item_corp_strawberry_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_inn_drink_10",
        "amount": 1
      }
    ],
    "machineId": "filling_pd_mc_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6",
      "bottle_filling"
    ]
  },
  {
    "id": "grinder_byproduct_potato_moss_1",
    "nameKey": "registry.item.item_byproduct_potato_moss_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_byproduct_potato_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_byproduct_potato_moss_1",
        "amount": 3
      }
    ],
    "machineId": "grinder_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "seedcollector_plant_strawberry_1",
    "nameKey": "registry.item.item_corp_strawberry_seed_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_strawberry_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_corp_strawberry_seed_1",
        "amount": 2
      }
    ],
    "machineId": "seedcol_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "filling_bottled_drink_4_1",
    "nameKey": "registry.item.item_inn_drink_4.name",
    "durationSeconds": 10,
    "inputs": [
      {
        "itemId": "item_iron_bottle",
        "amount": 1
      },
      {
        "itemId": "item_corp_sugarcane_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_inn_drink_4",
        "amount": 1
      }
    ],
    "machineId": "filling_pd_mc_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6",
      "bottle_filling"
    ]
  },
  {
    "id": "pool_ranch_fodder_1_2",
    "nameKey": "registry.item.item_ranch_fodder_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_byproduct_potato_moss_1",
        "amount": 1
      },
      {
        "itemId": "item_liquid_water",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_ranch_fodder_1",
        "amount": 1
      }
    ],
    "machineId": "mix_pool_2",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "pool_ranch_fodder_1",
    "nameKey": "registry.item.item_ranch_fodder_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_byproduct_potato_moss_1",
        "amount": 1
      },
      {
        "itemId": "item_liquid_water",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_ranch_fodder_1",
        "amount": 1
      }
    ],
    "machineId": "mix_pool_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "filling_bottled_drink_2_1",
    "nameKey": "registry.item.item_inn_drink_2.name",
    "durationSeconds": 10,
    "inputs": [
      {
        "itemId": "item_iron_bottle",
        "amount": 1
      },
      {
        "itemId": "item_ranch_milk_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_inn_drink_2",
        "amount": 1
      }
    ],
    "machineId": "filling_pd_mc_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6",
      "bottle_filling"
    ]
  },
  {
    "id": "filling_bottled_drink_7_1",
    "nameKey": "registry.item.item_inn_drink_7.name",
    "durationSeconds": 10,
    "inputs": [
      {
        "itemId": "item_iron_bottle",
        "amount": 1
      },
      {
        "itemId": "item_ranch_milk_2",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_inn_drink_7",
        "amount": 1
      }
    ],
    "machineId": "filling_pd_mc_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6",
      "bottle_filling"
    ]
  },
  {
    "id": "seedcollector_plant_bean_1",
    "nameKey": "registry.item.item_corp_bean_seed_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_bean_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_corp_bean_seed_1",
        "amount": 2
      }
    ],
    "machineId": "seedcol_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "seedcollector_plant_mushroom_1",
    "nameKey": "registry.item.item_corp_mushroom_seed_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_mushroom_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_corp_mushroom_seed_1",
        "amount": 2
      }
    ],
    "machineId": "seedcol_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "grinder_Ingredient_starch_1",
    "nameKey": "registry.item.item_Ingredient_starch_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_potato_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_Ingredient_starch_1",
        "amount": 3
      }
    ],
    "machineId": "grinder_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "seedcollector_plant_canolaflower_1",
    "nameKey": "registry.item.item_corp_canolaflower_seed_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_canolaflower_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_corp_canolaflower_seed_1",
        "amount": 2
      }
    ],
    "machineId": "seedcol_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "pool_Ingredient_oil_1",
    "nameKey": "registry.item.item_Ingredient_oil_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_canolaflower_1",
        "amount": 1
      },
      {
        "itemId": "item_liquid_water",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_Ingredient_oil_1",
        "amount": 1
      }
    ],
    "machineId": "mix_pool_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "grinder_Ingredient_flour_1",
    "nameKey": "registry.item.item_Ingredient_flour_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_plant_sp_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_Ingredient_flour_1",
        "amount": 3
      }
    ],
    "machineId": "grinder_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "grinder_Ingredient_paprika_1",
    "nameKey": "registry.item.item_Ingredient_paprika_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_plant_sp_2",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_Ingredient_paprika_1",
        "amount": 3
      }
    ],
    "machineId": "grinder_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "grinder_Ingredient_sugar_1",
    "nameKey": "registry.item.item_Ingredient_sugar_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_sugarcane_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_Ingredient_sugar_1",
        "amount": 3
      }
    ],
    "machineId": "grinder_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "grinder_byproduct_bean_moss_1",
    "nameKey": "registry.item.item_byproduct_bean_moss_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_byproduct_bean_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_byproduct_bean_moss_1",
        "amount": 3
      }
    ],
    "machineId": "grinder_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "pool_Ingredient_oil_1_2",
    "nameKey": "registry.item.item_Ingredient_oil_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_canolaflower_1",
        "amount": 1
      },
      {
        "itemId": "item_liquid_water",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_Ingredient_oil_1",
        "amount": 1
      }
    ],
    "machineId": "mix_pool_2",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "pool_ranch_fodder_2",
    "nameKey": "registry.item.item_ranch_fodder_2.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_byproduct_bean_moss_1",
        "amount": 1
      },
      {
        "itemId": "item_liquid_water",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_ranch_fodder_2",
        "amount": 1
      }
    ],
    "machineId": "mix_pool_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "pool_ranch_fodder_2_2",
    "nameKey": "registry.item.item_ranch_fodder_2.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_byproduct_bean_moss_1",
        "amount": 1
      },
      {
        "itemId": "item_liquid_water",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_ranch_fodder_2",
        "amount": 1
      }
    ],
    "machineId": "mix_pool_2",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "seedcollector_plant_cabbage_1",
    "nameKey": "registry.item.item_corp_cabbage_seed_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_cabbage_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_corp_cabbage_seed_1",
        "amount": 2
      }
    ],
    "machineId": "seedcol_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "seedcollector_plant_potato_1",
    "nameKey": "registry.item.item_corp_potato_seed_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_potato_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_corp_potato_seed_1",
        "amount": 2
      }
    ],
    "machineId": "seedcol_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "seedcollector_plant_sugarcane_1",
    "nameKey": "registry.item.item_corp_sugarcane_seed_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_sugarcane_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_corp_sugarcane_seed_1",
        "amount": 2
      }
    ],
    "machineId": "seedcol_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "seedcollector_plant_tomato_1",
    "nameKey": "registry.item.item_corp_tomato_seed_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_tomato_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_corp_tomato_seed_1",
        "amount": 2
      }
    ],
    "machineId": "seedcol_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  {
    "id": "seedcollector_plant_whitegourd_1",
    "nameKey": "registry.item.item_corp_whitegourd_seed_1.name",
    "durationSeconds": 2,
    "inputs": [
      {
        "itemId": "item_corp_whitegourd_1",
        "amount": 1
      }
    ],
    "outputs": [
      {
        "itemId": "item_corp_whitegourd_seed_1",
        "amount": 2
      }
    ],
    "machineId": "seedcol_1",
    "recipeType": "immediate-consume",
    "tags": [
      "introduced:1.6"
    ]
  },
  // =========================================================================
  // AKEData 1.7.2@12026241-3：明晦/衡相态、平衡炉与明晦炉
  // =========================================================================
  // 零件
  {
    id: "component_copper_ming_cmpt_1",
    nameKey: "registry.item.item_copper_ming_cmpt.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_ming", amount: 1 }],
    outputs: [{ itemId: "item_copper_ming_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "component_copper_hui_cmpt_1",
    nameKey: "registry.item.item_copper_hui_cmpt.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_hui", amount: 1 }],
    outputs: [{ itemId: "item_copper_hui_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "component_copper_bright_cmpt_1",
    nameKey: "registry.item.item_copper_bright_cmpt.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bright", amount: 1 }],
    outputs: [{ itemId: "item_copper_bright_cmpt", amount: 1 }],
    machineId: "cmpt_mc_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  // 合成制造
  // AI-CORRECTION 2026-11-25: 按 AKEData tools_proc_copper_xiranite_ming 订正明状息壤消耗为 5；
  // 私有注册表记录的 10 与解包不符。
  {
    id: "tools_proc_copper_xiranite_ming",
    nameKey: "registry.item.item_copper_xiranite_ming.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_copper_ming_cmpt", amount: 10 },
      { itemId: "item_xiranite_ming", amount: 5 },
    ],
    outputs: [{ itemId: "item_copper_xiranite_ming", amount: 5 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "tools_proc_copper_xiranite_hui",
    nameKey: "registry.item.item_copper_xiranite_hui.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_copper_hui_cmpt", amount: 15 },
      { itemId: "item_xiranite_enr_powder", amount: 2 },
    ],
    outputs: [{ itemId: "item_copper_xiranite_hui", amount: 5 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "tools_proc_copper_bright_cube",
    nameKey: "registry.item.item_copper_bright_cube.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_copper_bright_cmpt", amount: 5 },
      { itemId: "item_originium_enr_powder", amount: 5 },
    ],
    outputs: [{ itemId: "item_copper_bright_cube", amount: 5 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "tools_proc_battery_6_1",
    nameKey: "registry.item.item_proc_battery_6.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_xiranite_enr_heng", amount: 5 },
      { itemId: "item_originium_enr_powder", amount: 20 },
    ],
    outputs: [{ itemId: "item_proc_battery_6", amount: 1 }],
    machineId: "tools_asm_mc_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  // 提纯与转化
  {
    id: "liquid_purifier_gas_copper_bright_clear_1",
    nameKey: "registry.item.item_gas_copper_bright_clear.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_gas_copper_bright_turbid", amount: 2 },
      { itemId: "item_filter_core", amount: 2 },
    ],
    outputs: [{ itemId: "item_gas_copper_bright_clear", amount: 2 }],
    machineId: "liquid_purifier_1_gas",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "liquid_transmuter_2_gas_copper_enr_heng_1",
    nameKey: "registry.item.item_gas_copper_enr_heng.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_enr_heng", amount: 2 }],
    outputs: [{ itemId: "item_gas_copper_enr_heng", amount: 1 }],
    machineId: "transmuter_2_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "liquid_transmuter_2_copper_enr_heng_1",
    nameKey: "registry.item.item_copper_enr_heng.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper_enr_heng", amount: 1 }],
    outputs: [{ itemId: "item_copper_enr_heng", amount: 2 }],
    machineId: "transmuter_2_solidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "liquid_transmuter_2_gas_xiranite_enr_heng_1",
    nameKey: "registry.item.item_gas_xiranite_enr_heng.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_xiranite_enr_heng", amount: 2 }],
    outputs: [{ itemId: "item_gas_xiranite_enr_heng", amount: 1 }],
    machineId: "transmuter_2_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "liquid_transmuter_2_xiranite_enr_heng_1",
    nameKey: "registry.item.item_xiranite_enr_heng.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_xiranite_enr_heng", amount: 1 }],
    outputs: [{ itemId: "item_xiranite_enr_heng", amount: 2 }],
    machineId: "transmuter_2_solidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "liquid_transmuter_2_gas_copper_bright_clear_1",
    nameKey: "registry.item.item_gas_copper_bright_clear.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_copper_bright", amount: 2 }],
    outputs: [{ itemId: "item_gas_copper_bright_clear", amount: 2 }],
    machineId: "transmuter_2_gastrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "liquid_transmuter_2_copper_bright_1",
    nameKey: "registry.item.item_copper_bright.name",
    durationSeconds: 2,
    inputs: [{ itemId: "item_gas_copper_bright_clear", amount: 2 }],
    outputs: [{ itemId: "item_copper_bright", amount: 2 }],
    machineId: "transmuter_2_solidtrans",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  // AI-CORRECTION 2026-11-25: 按用户要求临时恢复为清型/浊型两条独立 50% 概率配方，
  // 与私有注册表的建模保持一致；真实解包仍是主产物加 50% 副产物，待副产物契约落地后替换。
  // AI-CORRECTION 2026-11-25: 前述“主产物固定为清型 x2”“主产物加 50% 副产物”均为错误事实判断。
  //   游戏实测为清型/浊型各 50% 互斥二选一，没有必出产物；解包 FactoryMachineCraftTable 的
  //   outcomes 与 byproduct 互为备选分支，byproduct.prob 是 byproduct 分支的占比。
  //   当前两条 probability: 0.5 的建模与游戏表现一致，副产物契约并非必需。
  //   规则见 .agents/skills/unpack-data-analysis/references/probability-recipes.md。
  {
    id: "gas_reactor_gas_copper_bright_clear_1",
    nameKey: "registry.item.item_gas_copper_bright_clear.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_gas_copper_enr_heng", amount: 1 },
      { itemId: "item_gas_xiranite_enr_heng", amount: 1 },
    ],
    outputs: [{ itemId: "item_gas_copper_bright_clear", amount: 2 }],
    machineId: "gas_reactor_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
    probability: 0.5,
  },
  {
    id: "gas_reactor_gas_copper_bright_turbid_1",
    nameKey: "registry.item.item_gas_copper_bright_turbid.name",
    durationSeconds: 2,
    inputs: [
      { itemId: "item_gas_copper_enr_heng", amount: 1 },
      { itemId: "item_gas_xiranite_enr_heng", amount: 1 },
    ],
    outputs: [{ itemId: "item_gas_copper_bright_turbid", amount: 2 }],
    machineId: "gas_reactor_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
    probability: 0.5,
  },
  // 平衡炉
  {
    id: "magic_balancer_1_copper_enr",
    nameKey: "registry.recipe.magic_balancer_1_copper_enr.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_copper_ming", amount: 10 },
      { itemId: "item_copper_hui", amount: 10 },
    ],
    outputs: [{ itemId: "item_copper_enr", amount: 5 }],
    machineId: "magic_balancer_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "magic_balancer_1_xiranite_enr",
    nameKey: "registry.recipe.magic_balancer_1_xiranite_enr.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_xiranite_ming", amount: 5 },
      { itemId: "item_xiranite_hui", amount: 5 },
    ],
    outputs: [{ itemId: "item_xiranite_enr_powder", amount: 2 }],
    machineId: "magic_balancer_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  {
    id: "magic_balancer_1_copper_bright_1",
    nameKey: "registry.recipe.magic_balancer_1_copper_bright_1.name",
    durationSeconds: 10,
    inputs: [
      { itemId: "item_xiranite_enr_heng", amount: 10 },
      { itemId: "item_copper_enr_heng", amount: 10 },
    ],
    outputs: [{ itemId: "item_copper_bright", amount: 5 }],
    machineId: "magic_balancer_1",
    recipeType: "immediate-consume",
    tags: ["introduced:1.7"],
  },
  // 明晦炉
  {
    id: "r_magic_spawner_xiranite_consumption_internal",
    nameKey: "registry.recipe.internal_device_consumption.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    outputs: [],
    machineId: "magic_spawner_1",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG, CONSUMPTION_RECIPE_TAG],
  },
  {
    id: "r_bipolar_magic_spawner_xiranite_consumption_internal",
    nameKey: "registry.recipe.internal_device_consumption.name",
    durationSeconds: 10,
    inputs: [{ itemId: "item_gas_xiranite", amount: 1 }],
    outputs: [],
    machineId: "magic_spawner_2",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG, CONSUMPTION_RECIPE_TAG],
  },
  {
    id: "r_magic_spawner_ming",
    nameKey: "registry.recipe.r_magic_spawner_ming.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [],
    outputs: [],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.ming,
    ownerDeviceId: "magic_spawner_1",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
    periodicRangeConversion: { rangeIds: ["east"], side: 0, programId: MAGIC_SPAWNER_FORMATION.id },
  },
  {
    id: "r_magic_spawner_hui",
    nameKey: "registry.recipe.r_magic_spawner_hui.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [],
    outputs: [],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.hui,
    ownerDeviceId: "magic_spawner_1",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
    periodicRangeConversion: { rangeIds: ["east"], side: 1, programId: MAGIC_SPAWNER_FORMATION.id },
  },
  {
    id: "r_bipolar_magic_spawner_ming",
    nameKey: "registry.recipe.r_bipolar_magic_spawner_ming.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [],
    outputs: [],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.ming,
    ownerDeviceId: "magic_spawner_2",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
    periodicRangeConversion: { rangeIds: ["east", "south"], side: 0, programId: MAGIC_SPAWNER_FORMATION.id },
  },
  {
    id: "r_bipolar_magic_spawner_hui",
    nameKey: "registry.recipe.r_bipolar_magic_spawner_hui.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [],
    outputs: [],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.hui,
    ownerDeviceId: "magic_spawner_2",
    recipeType: "reserved-item",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
    periodicRangeConversion: { rangeIds: ["east", "south"], side: 1, programId: MAGIC_SPAWNER_FORMATION.id },
  },
  // 2026-11-25：区域环境转化的真实占位配方。区域设备没有配方通道，仿真永远不会选中；
  // 静态输入输出供产线规划按 100% 1:1 计算，替代自动生成候选。
  // AI-CORRECTION 2026-11-26: 阵列到期时按同一条物料配方的行为结算。
  {
    id: "r_magic_spawner_range_ming_xiranite",
    nameKey: "registry.item.item_xiranite_ming.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [{ itemId: "item_xiranite_powder", amount: 1 }],
    outputs: [{ itemId: "item_xiranite_ming", amount: 1 }],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.ming,
    recipeType: "immediate-consume",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
  {
    id: "r_magic_spawner_range_ming_copper",
    nameKey: "registry.item.item_copper_ming.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [{ itemId: "item_copper_nugget", amount: 1 }],
    outputs: [{ itemId: "item_copper_ming", amount: 1 }],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.ming,
    recipeType: "immediate-consume",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
  {
    id: "r_magic_spawner_range_hui_xiranite",
    nameKey: "registry.item.item_xiranite_hui.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [{ itemId: "item_xiranite_powder", amount: 1 }],
    outputs: [{ itemId: "item_xiranite_hui", amount: 1 }],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.hui,
    recipeType: "immediate-consume",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
  {
    id: "r_magic_spawner_range_hui_copper",
    nameKey: "registry.item.item_copper_hui.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [{ itemId: "item_copper_nugget", amount: 1 }],
    outputs: [{ itemId: "item_copper_hui", amount: 1 }],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.hui,
    recipeType: "immediate-consume",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
  {
    id: "r_magic_spawner_range_heng_xiranite",
    nameKey: "registry.item.item_xiranite_enr_heng.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [{ itemId: "item_xiranite_powder", amount: 1 }],
    outputs: [{ itemId: "item_xiranite_enr_heng", amount: 1 }],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.heng,
    recipeType: "immediate-consume",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
  {
    id: "r_magic_spawner_range_heng_copper",
    nameKey: "registry.item.item_copper_enr_heng.name",
    durationSeconds: MAGIC_SPAWNER_FORMATION.periodSeconds,
    inputs: [{ itemId: "item_copper_nugget", amount: 1 }],
    outputs: [{ itemId: "item_copper_enr_heng", amount: 1 }],
    machineId: MAGIC_SPAWNER_RANGE_DEVICE_IDS.heng,
    recipeType: "immediate-consume",
    tags: [TOOLBOX_HIDDEN_RECIPE_TAG],
  },
];

// AI-REMOVED 2026-11-26:
// Reason: ST3-RQ-002 物料关系、分层概率和投影范围分别由配方行为及本地口声明。
// Trigger: 阵列四层必成、双口独立和跨读者单一配方来源的已确认需求。
// Evidence: 此文件的原有声明或消费者引用已迁入下述实现，回归清单见 ST3-RQ-002 执行日志。
// Replacement: registry/recipe-definition.ts、registry/entity-definition.ts 与 shared/formation-recipes.ts
// Risk: 恢复历史逻辑会同时启用两条业务路径。
// Human Review: Required
//
// Original code:
// import type { PeriodicRangeConversionProgram } from "@/domain/registry/types/periodic-range-conversion";
//
// import { ENVIRONMENT_RANGE_PLACEHOLDER_RECIPE_TAG, MAGIC_SPAWNER_RANGE_DEVICE_IDS } from "@/shared/magic-spawner-range";
//
// /**
//  * 明晦炉与分影明晦炉共用的周期转化程序。
//  * effects 顺序固定为：单侧明、单侧晦、双侧配对成衡。
//  */
// const MAGIC_SPAWNER_PROGRAM: PeriodicRangeConversionProgram = {
//   id: "stacked-environment-transformation",
//   periodSeconds: 10,
//   effects: [
//     {
//       probabilityByLayer: [0.2, 0.4, 0.6, 1],
//       outputItemByInputId: {
//         item_xiranite_powder: "item_xiranite_ming",
//         item_copper_nugget: "item_copper_ming",
//       },
//     },
//     {
//       probabilityByLayer: [0.2, 0.4, 0.6, 1],
//       outputItemByInputId: {
//         item_xiranite_powder: "item_xiranite_hui",
//         item_copper_nugget: "item_copper_hui",
//       },
//     },
//     {
//       probabilityByLayer: [0.4, 0.8],
//       outputItemByInputId: {
//         item_xiranite_powder: "item_xiranite_enr_heng",
//         item_copper_nugget: "item_copper_enr_heng",
//       },
//     },
//   ],
// };
//
//     durationSeconds: 10,
//
//     periodicRangeConversion: { rangeIds: ["east"], side: 0, program: MAGIC_SPAWNER_PROGRAM },
//
//     durationSeconds: 10,
//
//     periodicRangeConversion: { rangeIds: ["east"], side: 1, program: MAGIC_SPAWNER_PROGRAM },
//
//     durationSeconds: 10,
//
//     periodicRangeConversion: { rangeIds: ["east", "south"], side: 0, program: MAGIC_SPAWNER_PROGRAM },
//
//     durationSeconds: 10,
//
//     periodicRangeConversion: { rangeIds: ["east", "south"], side: 1, program: MAGIC_SPAWNER_PROGRAM },
//
//     durationSeconds: 10,
//
//     tags: [TOOLBOX_HIDDEN_RECIPE_TAG, ENVIRONMENT_RANGE_PLACEHOLDER_RECIPE_TAG],
//
//     durationSeconds: 10,
//
//     tags: [TOOLBOX_HIDDEN_RECIPE_TAG, ENVIRONMENT_RANGE_PLACEHOLDER_RECIPE_TAG],
//
//     durationSeconds: 10,
//
//     tags: [TOOLBOX_HIDDEN_RECIPE_TAG, ENVIRONMENT_RANGE_PLACEHOLDER_RECIPE_TAG],
//
//     durationSeconds: 10,
//
//     tags: [TOOLBOX_HIDDEN_RECIPE_TAG, ENVIRONMENT_RANGE_PLACEHOLDER_RECIPE_TAG],
//
//     durationSeconds: 10,
//
//     tags: [TOOLBOX_HIDDEN_RECIPE_TAG, ENVIRONMENT_RANGE_PLACEHOLDER_RECIPE_TAG],
//
//     durationSeconds: 10,
//
//     tags: [TOOLBOX_HIDDEN_RECIPE_TAG, ENVIRONMENT_RANGE_PLACEHOLDER_RECIPE_TAG],
