import { describe, expect, it } from "vitest";
import { createRegistryContract } from "@/registry";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "./blueprint-test-helpers";
import { runRegionalBlueprintSimulation } from "./regional-blueprint-runner";

describe("Factorio 区域会话", () => {
  it("后台基地入仓的蓝铁块可被另一基地取用", { timeout: 15_000 }, async () => {
    const registry = createRegistryContract();
    const [currentBaseId, producerBaseId] = registry.baseDefinitions
      .filter(definition => definition.tag === "武陵" && !definition.isDraft)
      .map(definition => definition.id);

    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/regional-session/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("region-consumer", [
    //       createEntity("unloader", "unloader_1", 51, 34, 270),
    //       createEntity("belt_0", "belt_straight_1x1", 52, 35, 0),
    //     ], [
    //       createWarehouseSlotLink("unloader", "item_copper_ore"),
    //     ])
    const consumer = loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/regional-session/scene-01-region-consumer-f2aaaac3.schema7.json");

    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/regional-session/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("region-producer", [
    //       createEntity("unloader", "unloader_1", 51, 34, 270, {
    //         "storageSlotGroups[0].slots[0].ignoreStock": true,
    //       }),
    //       createEntity("belt_0", "belt_straight_1x1", 52, 35, 0),
    //       createEntity("loader", "loader_1", 53, 34, 270),
    //     ], [
    //       createWarehouseSlotLink("unloader", "item_copper_ore"),
    //     ])
    const producer = loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/regional-session/scene-02-region-producer-fa4031d0.schema7.json");

    // AI-CORRECTION 2026-12-03: 共享仓库场景改用真实 Factorio 库存。
    // 两基地以有限的蓝铁块交接，后台协议储存箱预装一块；武陵默认无限的赤铜矿无法验证共享库存变化。
    const report = await runRegionalBlueprintSimulation({
      registry,
      scenario: {
        name: "shared-warehouse-regional-session",
        currentBaseId: currentBaseId!,
        regionTag: "武陵",
        documentsByBaseId: {
          [currentBaseId!]: { ...createWorldDocumentFromBlueprint(consumer), baseId: currentBaseId! },
          [producerBaseId!]: { ...createWorldDocumentFromBlueprint(producer), baseId: producerBaseId! },
        },
        untilSeconds: 15,
        captureMilliseconds: Array.from({ length: 59 }, (_, index) => (index + 1) * 250),
        timeoutMs: 12_000,
      },
    });
    const transfers = report.captures.flatMap(capture => capture.transfers)
      .filter(transfer => transfer.itemType === "item_iron_nugget");
    expect(transfers).toEqual([expect.objectContaining({
      sourceSlotId: expect.stringContaining("device:unloader"),
      targetSlotId: expect.stringContaining("device:belt_0"),
      itemType: "item_iron_nugget",
      amount: 1,
    })]);
    expect(report.captures.at(-1)?.warehouseCounts["item_iron_nugget"] ?? 0).toBe(0);
  });
});
