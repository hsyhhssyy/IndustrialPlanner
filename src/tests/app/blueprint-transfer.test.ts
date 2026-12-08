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

  it.each([
    ["裸游戏正文", "未命名蓝图", (body: object) => body],
    ["akeblueprint/1 交换文件", "外层交换名", (body: object) => ({
      format: "akeblueprint/1",
      blueprint_name: "外层交换名",
      blue_print_data: body,
    })],
    ["AKE preview_ready 包装", "未命名蓝图", (body: object) => ({
      status: "preview_ready",
      blueprint: body,
    })],
    ["仅含 blueprint 的包装", "未命名蓝图", (body: object) => ({ blueprint: body })],
  ] as const)("接受缺失正文 name 的%s，并保留实体、填充默认名称与空描述", (_label, expectedName, wrap) => {
    const registry = createRegistryContract();
    const { name: _name, ...body } = akeSitePreview.blueprint;
    const input = wrap(body);
    const blueprint = parseBlueprintTransferText(JSON.stringify(input), registry);

    expect(blueprint).toMatchObject({
      name: expectedName,
      description: "",
      entities: { "game-node:1": { definitionId: "unloader_1" } },
    });
  });

  it("正文非空名称优先于交换文件外层名称，空白名称才回退到外层名称", () => {
    const registry = createRegistryContract();
    const body = { ...akeSitePreview.blueprint, name: "  正文名称  " };
    const exchange = {
      format: "akeblueprint/1",
      blueprint_name: "外层名称",
      blue_print_data: body,
    };

    expect(parseBlueprintTransferText(JSON.stringify(exchange), registry)?.name).toBe("正文名称");
    expect(parseBlueprintTransferText(JSON.stringify({
      ...exchange,
      blue_print_data: { ...body, name: "   " },
    }), registry)?.name).toBe("外层名称");
  });

  it("缺少正文名称且无外层名称时使用未命名蓝图", () => {
    const registry = createRegistryContract();
    const body = { ...akeSitePreview.blueprint, name: "" };

    expect(parseBlueprintTransferText(JSON.stringify(body), registry)?.name).toBe("未命名蓝图");
  });

  it("正文 name 不是字符串时使用默认名称，交换文件外层名称为空白时也使用默认名称", () => {
    const registry = createRegistryContract();
    const body = { ...akeSitePreview.blueprint, name: 42 };
    const exchange = {
      format: "akeblueprint/1",
      blueprint_name: "   ",
      blue_print_data: body,
    };

    expect(parseBlueprintTransferText(JSON.stringify(exchange), registry)?.name).toBe("未命名蓝图");
  });

  it.each([
    ["尺寸无效", (body: typeof akeSitePreview.blueprint) => ({ ...body, bp_size: { x_len: 0, z_len: 18 } })],
    ["AKE 预览未就绪", (body: typeof akeSitePreview.blueprint) => ({
      status: "processing",
      blueprint: body,
    })],
  ] as const)("仍拒绝%s", (_label, alter) => {
    const registry = createRegistryContract();
    const body = { ...akeSitePreview.blueprint, name: "" };
    expect(parseBlueprintTransferText(JSON.stringify(alter(body)), registry)).toBeNull();
  });
});
