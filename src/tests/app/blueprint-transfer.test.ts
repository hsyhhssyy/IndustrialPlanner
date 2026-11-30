import { describe, expect, it } from "vitest";
import {
  createImportedBlueprintDocument,
  importedBlueprintNeedsMigration,
  parseBlueprintTransferText,
} from "@/app/blueprint/blueprint-transfer";
import { BLUEPRINT_SCHEMA_VERSION } from "@/domain/document/blueprint-document";
import { createRegistryContract } from "@/registry";
import akeSitePreview from "../fixtures/blueprints/ake-site-preview.json";
import akeSiteTestReactor from "../fixtures/blueprints/ake-site-test-reactor.json";

describe("单图 JSON 导入", () => {
  it("从仅含 blueprint 的 TestReactor 预览导入两种反应池", () => {
    const registry = createRegistryContract();
    const blueprint = parseBlueprintTransferText(JSON.stringify(akeSiteTestReactor), registry);

    expect(blueprint).toMatchObject({
      name: "TestReactor",
      entities: {
        "game-node:1": { definitionId: "mix_pool_2" },
        "game-node:2": { definitionId: "mix_pool_1" },
      },
    });
  });

  it("将 AKE蓝图站格式解析为当前版本的蓝图，无需执行历史迁移", () => {
    const registry = createRegistryContract();
    const blueprint = parseBlueprintTransferText(JSON.stringify(akeSitePreview), registry);

    expect(blueprint).toMatchObject({
      schemaVersion: BLUEPRINT_SCHEMA_VERSION,
      name: akeSitePreview.blueprint.name,
      baseId: "draft_box",
      entityOrder: ["game-node:1"],
    });
    expect(importedBlueprintNeedsMigration(blueprint!)).toBe(false);
    const imported = createImportedBlueprintDocument(blueprint!);
    expect(importedBlueprintNeedsMigration(imported)).toBe(false);
  });
});
