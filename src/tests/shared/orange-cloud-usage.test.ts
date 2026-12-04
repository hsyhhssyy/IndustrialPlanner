import { describe, expect, it } from "vitest";
import { orangeCloudAssetKey, type OrangeCloudAsset, type OrangeCloudCollection, type OrangeCloudView } from "@/shared/storage/orange-cloud-data";
import { estimateOrangeCloudUsage } from "@/shared/storage/orange-cloud-usage";

function asset(collection: OrangeCloudCollection, assetId: string, bodyBytes: number,
  deletedAt: string | null = null): OrangeCloudAsset {
  return {collection, assetId, bodyBytes, deletedAt, revision: 1, contentHash: deletedAt ? null : "fixture", value: undefined};
}

function view(assets: readonly OrangeCloudAsset[], indexBytesByCollection?: OrangeCloudView["indexBytesByCollection"]): OrangeCloudView {
  return {accountKey: "fixture", sessionId: "fixture-session", recordId: 1, indexBytesByCollection,
    assets: Object.fromEntries(assets.map(item => [orangeCloudAssetKey(item.collection, item.assetId), item]))};
}

describe("酸橙云已发布内容的分类用量", () => {
  it("只统计已发布正文以及各业务目录份额，未知用量和可用空间各自计算", () => {
    const index = view([
      asset("blueprints", "cloud-bp", 110),
      asset("blueprint-folders", "folder", 900),
      asset("world-documents", "base", 90),
      asset("custom-modules", "module", 50),
      asset("module-canvases", "canvas", 50),
      asset("production-planning", "single", 60),
      asset("production-planning", "obsolete", 500),
      asset("blueprints", "withdrawn", 600, "2026-12-04T00:00:00Z"),
    ], {"blueprint-folders": 10, "custom-module-folders": 10, "module-canvas-folders": 20});
    expect(estimateOrangeCloudUsage(index, {usedBytes: 700, remainingBytes: 300})).toEqual({
      blueprints: 120, bases: 90, modules: 60, canvases: 70, planning: 60, unknown: 300, available: 300,
    });
  });

  it("可归属索引份额只算一次，无归属的共享开销保留在未知项", () => {
    const index = view([asset("blueprints", "a", 100), asset("world-documents", "b", 200)],
      {blueprints: 15, "world-documents": 30});
    expect(estimateOrangeCloudUsage(index, {usedBytes: 400, remainingBytes: 600})).toEqual({
      blueprints: 115, bases: 230, modules: 0, canvases: 0, planning: 0, unknown: 55, available: 600,
    });
  });

  it("估计超过已用时同比缩减，累积边界按固定顺序处理剩余整字节", () => {
    const index = view([asset("blueprints", "a", 300), asset("world-documents", "b", 200)]);
    expect(estimateOrangeCloudUsage(index, {usedBytes: 400, remainingBytes: 600})).toEqual({
      blueprints: 240, bases: 160, modules: 0, canvases: 0, planning: 0, unknown: 0, available: 600,
    });
    const thirds = view([asset("custom-modules", "c", 5), asset("world-documents", "b", 5), asset("blueprints", "a", 5)]);
    expect(estimateOrangeCloudUsage(thirds, {usedBytes: 10, remainingBytes: 30})).toEqual({
      blueprints: 3, bases: 4, modules: 3, canvases: 0, planning: 0, unknown: 0, available: 30,
    });
  });

  it.each(["无新记录", "明细不可用"])("%s时已用全部归未知，零容量也不会产生负分段", reason => {
    const index = reason === "明细不可用" ? null : {...view([]), recordId: null};
    expect(estimateOrangeCloudUsage(index, {usedBytes: 150, remainingBytes: 850})).toEqual({
      blueprints: 0, bases: 0, modules: 0, canvases: 0, planning: 0, unknown: 150, available: 850,
    });
    expect(estimateOrangeCloudUsage(index, {usedBytes: 0, remainingBytes: 0}).unknown).toBe(0);
    expect(estimateOrangeCloudUsage(index, {usedBytes: 24, remainingBytes: 0}).unknown).toBe(24);
  });
});
