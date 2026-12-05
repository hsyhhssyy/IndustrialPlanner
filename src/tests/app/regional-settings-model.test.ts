import { describe, expect, it } from "vitest";

import {
  createDefaultRegionalSettingsAsset,
  normalizeRegionalSettingsAsset,
  REGIONAL_SETTINGS_SCHEMA_VERSION,
  resolveFixedInfiniteRegionalResourceItemIds,
  resolveRegionalResourceSettings,
} from "@/app/regional-settings";
import { createRegistryContract } from "@/registry";
import { createRegionalDarkPipeLink } from "@/shared/dark-pipe-link";

describe("地区资源设置模型", () => {
  const registry = createRegistryContract();

  it("缺少地区覆盖时默认为全部可配置自然资源无穷", () => {
    expect(createDefaultRegionalSettingsAsset().multiBaseEnabled).toBe(false);
    const resources = resolveRegionalResourceSettings(
      createDefaultRegionalSettingsAsset(),
      "武陵",
      registry.itemDefinitions,
    );

    expect(resources.length).toBeGreaterThan(0);
    expect(resources.every((resource) => resource.mode === "infinite")).toBe(true);
    expect(resources.map((resource) => resource.itemId)).toEqual(expect.arrayContaining([
      "item_originium_ore",
      "item_iron_ore",
      "item_copper_ore",
      "item_quartz_sand",
      "item_gas_inert",
      "item_gas_xiranite",
    ]));
  });

  it("清水和沉积酸固定为无限资源且不会进入地区编辑值", () => {
    expect(resolveFixedInfiniteRegionalResourceItemIds(registry.itemDefinitions)).toEqual([
      "item_liquid_acid",
      "item_liquid_water",
    ]);

    const normalized = normalizeRegionalSettingsAsset({
      schemaVersion: 1,
      multiBaseEnabled: true,
      regions: {
        武陵: {
          resources: [
            { itemId: "item_liquid_water", mode: "rate", perMinute: 10 },
            { itemId: "item_originium_ore", mode: "rate", perMinute: 540 },
          ],
        },
      },
    }, registry.itemDefinitions);

    // AI-REMOVED 2026-12-06:
    // Reason: 多基地选择仍由地区资产持久化；上一轮错误假设该字段已删除。
    // Trigger: 用户更正“实验选项恒定开启”与“功能恒定开启”的区别。
    // Evidence: RegionalSettingsAsset.normalize 保留 true/false，缺失字段默认 false。
    // Replacement: 下方断言旧地区资产的 true 被保留。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // expect(normalized).not.toHaveProperty("multiBaseEnabled");
    expect(normalized?.multiBaseEnabled).toBe(true);
    expect(normalized?.regions["武陵"]?.resources).toEqual([
      { itemId: "item_originium_ore", mode: "rate", perMinute: 540 },
    ]);
  });

  it.each([false, true])("保留旧地区资产中的多基地选择 %s", (multiBaseEnabled) => {
    const normalized = normalizeRegionalSettingsAsset({
      schemaVersion: 1,
      multiBaseEnabled,
      regions: {},
    }, registry.itemDefinitions);

    expect(normalized?.multiBaseEnabled).toBe(multiBaseEnabled);
  });

  it("旧地区资产缺少多基地字段时默认关闭", () => {
    const normalized = normalizeRegionalSettingsAsset({
      schemaVersion: 1,
      regions: {},
    }, registry.itemDefinitions);

    expect(normalized?.multiBaseEnabled).toBe(false);
  });

  it("允许配置非自然资源与任意正整数有限速率，并拒绝非正整数速率", () => {
    const valid = normalizeRegionalSettingsAsset({
      schemaVersion: REGIONAL_SETTINGS_SCHEMA_VERSION,
      regions: {
        武陵: {
          resources: [
            { itemId: "item_originium_ore", mode: "rate", perMinute: 1 },
            { itemId: "item_iron_ore", mode: "rate", perMinute: 11 },
            { itemId: "item_originium_enr_powder", mode: "rate", perMinute: 25 },
          ],
        },
      },
    }, registry.itemDefinitions);

    expect(valid?.regions["武陵"]?.resources).toEqual([
      { itemId: "item_iron_ore", mode: "rate", perMinute: 11 },
      { itemId: "item_originium_enr_powder", mode: "rate", perMinute: 25 },
      { itemId: "item_originium_ore", mode: "rate", perMinute: 1 },
    ]);

    for (const perMinute of [0, -10, 1.5]) {
      const normalized = normalizeRegionalSettingsAsset({
        schemaVersion: 1,
        regions: {
          武陵: {
            resources: [{ itemId: "item_originium_ore", mode: "rate", perMinute }],
          },
        },
      }, registry.itemDefinitions);

      expect(normalized?.regions["武陵"]?.resources).toEqual([]);
    }
  });

  it("将 schema 1 升级为空暗管关系，并在 schema 2 归一化跨基地一对一关系", () => {
    const legacy = normalizeRegionalSettingsAsset({
      schemaVersion: 1,
      regions: {},
      darkPipeLinks: [{
        inlet: { baseId: "wuling_protocol_core", entityId: "legacy-inlet" },
        outlet: { baseId: "wuling_tianwangping_aid", entityId: "legacy-outlet" },
      }],
    }, registry.itemDefinitions);
    expect(legacy).toMatchObject({
      schemaVersion: REGIONAL_SETTINGS_SCHEMA_VERSION,
      darkPipeLinks: [],
    });

    const inlet = { baseId: "wuling_protocol_core", entityId: "inlet" };
    const outlet = { baseId: "wuling_tianwangping_aid", entityId: "outlet" };
    const normalized = normalizeRegionalSettingsAsset({
      schemaVersion: REGIONAL_SETTINGS_SCHEMA_VERSION,
      regions: {},
      darkPipeLinks: [
        { id: "ignored", inlet, outlet },
        {
          id: "duplicate-endpoint",
          inlet,
          outlet: { baseId: "wuling_heart_repair_station", entityId: "other-outlet" },
        },
        {
          id: "same-base",
          inlet: { baseId: "wuling_protocol_core", entityId: "local-inlet" },
          outlet: { baseId: "wuling_protocol_core", entityId: "local-outlet" },
        },
      ],
    }, registry.itemDefinitions);

    expect(normalized?.darkPipeLinks).toEqual([
      createRegionalDarkPipeLink({ inlet, outlet }),
    ]);
  });
});
