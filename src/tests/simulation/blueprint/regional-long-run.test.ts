import { describe, expect, it } from "vitest";
import { createRegistryContract } from "@/registry";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "../blueprint-test-helpers";
import { runRegionalBlueprintSimulation } from "../regional-blueprint-runner";

describe("Factorio 区域会话", () => {
  it("连续运行十分钟保持库存非负", { timeout: 120_000 }, async () => {
    const registry = createRegistryContract();
    const [currentBaseId, producerBaseId] = registry.baseDefinitions
      .filter(definition => definition.tag === "武陵" && !definition.isDraft)
      .map(definition => definition.id);

    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/regional-long-run/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("region-long-consumer", [
    //       createEntity("unloader", "unloader_1", 51, 34, 270),
    //       createEntity("belt_0", "belt_straight_1x1", 52, 35, 0),
    //     ], [
    //       createWarehouseSlotLink("unloader", "item_copper_ore"),
    //     ])
    const consumer = loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/regional-long-run/scene-01-region-long-consumer-2d13761d.schema7.json");

    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/regional-long-run/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("region-long-producer", [
    //       createEntity("unloader", "unloader_1", 51, 34, 270, {
    //         "storageSlotGroups[0].slots[0].ignoreStock": true,
    //       }),
    //       createEntity("belt_0", "belt_straight_1x1", 52, 35, 0),
    //       createEntity("loader", "loader_1", 53, 34, 270),
    //     ], [
    //       createWarehouseSlotLink("unloader", "item_copper_ore"),
    //     ])
    const producer = loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/regional-long-run/scene-02-region-long-producer-9372c5d2.schema7.json");

    // AI-CORRECTION 2026-12-03: 共享仓库场景改用真实 Factorio 库存。
    // 两基地以有限的蓝铁块交接，后台协议储存箱预装一块；武陵默认无限的赤铜矿无法验证共享库存变化。
    const report = await runRegionalBlueprintSimulation({
      registry,
      scenario: {
        name: "shared-warehouse-regional-long-run",
        currentBaseId: currentBaseId!,
        regionTag: "武陵",
        documentsByBaseId: {
          [currentBaseId!]: { ...createWorldDocumentFromBlueprint(consumer), baseId: currentBaseId! },
          [producerBaseId!]: { ...createWorldDocumentFromBlueprint(producer), baseId: producerBaseId! },
        },
        untilSeconds: 600,
        captureMilliseconds: Array.from({ length: 1200 }, (_, index) => (index + 1) * 500),
        timeoutMs: 110_000,
      },
    });
    expect(report.captures).toHaveLength(1_200);
    const delivered = report.captures.flatMap(capture => capture.transfers)
      .filter(transfer => transfer.itemType === "item_iron_nugget" && transfer.targetSlotId.includes("device:belt_0"));
    expect(delivered).toEqual([expect.objectContaining({ amount: 1 })]);
    for (const capture of report.captures) {
      expect(capture.committedTickNumber).toBe(capture.requestedTickNumber);
      expect(Object.values(capture.warehouseCounts).every(count => count >= 0)).toBe(true);
    }
  });
});
