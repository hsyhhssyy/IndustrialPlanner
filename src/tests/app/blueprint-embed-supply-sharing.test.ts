// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseBlueprintEmbedOptions } from "@/app/embed";
import { createEmbedSupplySharing, type EmbedSupplySelection } from "@/app/embed/supply-sharing";
import type { WorldDocument, WorldEntity } from "@/domain/document/world-document";

const layout = [{ f: "same.json", p: "0x0" }, { f: "same.json", p: "20x0" }];
const water = "item_liquid_water";
const sewage = "item_liquid_sewage";
const crop = "item_plant_moss_1";
const seed = "item_plant_moss_seed_1";
const portId = "fluid_output/out_e_1";

function entity(id: string, definitionId: string, x: number): WorldEntity {
  return { id, definitionId, position: { x, y: 0 }, rotation: 0, config: {}, tags: [] };
}

const entities = [
  entity("embed-1:valve", "udpipe_unloader_1", 0),
  entity("embed-2:valve", "udpipe_unloader_1", 20),
  entity("embed-1:seedcol", "seedcol_1", 4),
  entity("embed-2:seedcol", "seedcol_1", 24),
];
const document = {
  baseId: "wuling_old_dam_construction_site",
  entities: Object.fromEntries(entities.map(value => [value.id, value])),
  entityOrder: entities.map(value => value.id),
  slotLinks: [],
} satisfies Pick<WorldDocument, "baseId" | "entities" | "entityOrder" | "slotLinks">;
const targets = [
  { entityId: "embed-1:valve", kind: "fluid", portId, itemIds: [water, sewage], status: "ambiguous" },
  { entityId: "embed-2:valve", kind: "fluid", portId, itemIds: [water, sewage], status: "ambiguous" },
  { entityId: "embed-1:seedcol", kind: "plant", itemIds: [crop] },
  { entityId: "embed-2:seedcol", kind: "plant", itemIds: [crop] },
] as const;
const selections = [
  { kind: "fluid", entityId: "embed-1:valve", portId, itemId: water },
  { kind: "fluid", entityId: "embed-2:valve", portId, itemId: null },
  { kind: "plant", entityId: "embed-2:seedcol", itemId: crop },
] as const satisfies readonly EmbedSupplySelection[];

function page() {
  const url = new URL("https://planner.example/viewer/");
  url.searchParams.set("embed", JSON.stringify(layout));
  url.searchParams.set("baseId", document.baseId);
  url.searchParams.set("warmupSeconds", "12");
  url.searchParams.set("view", "blueprint");
  return url;
}

function open(url: URL, nextTargets: Parameters<typeof createEmbedSupplySharing>[0]["targets"] = targets) {
  const options = parseBlueprintEmbedOptions(url.href);
  if (options.layoutUrl !== undefined) throw new Error("本用例使用已解析的内联清单。");
  return createEmbedSupplySharing({ document, options, targets: nextTargets, href: url.href });
}

describe("只读蓝图供料链接", () => {
  it("在同文件不同实例按源实体及端口还原供料和植物选择，清除覆盖恢复自动", async () => {
    const initial = page();
    const sharing = await open(initial);
    const linked = sharing.createUrl(selections);
    for (const name of ["embed", "baseId", "warmupSeconds", "view"]) {
      expect(linked.searchParams.get(name)).toEqual(initial.searchParams.get(name));
    }
    const restored = await open(linked);
    expect(restored.rejectedOverrides).toBe(false);
    expect(restored.initialSelections).toEqual(selections);
    expect(restored.createUrl([]).href).toBe(initial.href);
    initial.searchParams.set("custom", "当次会话参数");
    initial.hash = "bookmark";
    const updated = restored.createUrl(selections, initial.href);
    expect(updated.searchParams.get("custom")).toBe("当次会话参数");
    expect(updated.hash).toBe("#bookmark");
  });

  it.each(["duplicate", "wrong-plant-item", "wrong-port", "foreign-layout"])(
    "拒绝相应无效覆盖并保留明确诊断：%s",
    async (error) => {
      const url = (await open(page())).createUrl(selections);
      const payload = JSON.parse(url.searchParams.get("supply")!);
      if (error === "duplicate") payload[2].push(payload[2][0]);
      if (error === "wrong-plant-item") payload[2][2][4] = seed;
      if (error === "wrong-port") payload[2][1][3] = "unknown-port";
      if (error === "foreign-layout") url.searchParams.set("embed", JSON.stringify(layout.toReversed()));
      url.searchParams.set("supply", JSON.stringify(payload));
      const rejected = await open(url);
      expect(rejected.rejectedOverrides).toBe(true);
      const retained = {
        duplicate: [selections[1], selections[2]],
        "wrong-plant-item": [selections[0], selections[1]],
        "wrong-port": [selections[0], selections[2]],
        "foreign-layout": [],
      };
      expect(rejected.initialSelections).toEqual(retained[error as keyof typeof retained]);
    },
  );

  it("失去歧义的流体覆盖过期，合法采种机选择仍可独立恢复", async () => {
    const currentTargets = targets.map(target => target.kind === "fluid"
      ? { ...target, status: "automatic" as const } : target);
    const sharing = await open(page());
    const rejected = await open(sharing.createUrl(selections), currentTargets);
    expect(rejected.rejectedOverrides).toBe(true);
    expect(rejected.initialSelections).toEqual([selections[2]]);
    const restored = await open(sharing.createUrl([selections[2]]), currentTargets);
    expect(restored.rejectedOverrides).toBe(false);
    expect(restored.initialSelections).toEqual([selections[2]]);
  });
});
