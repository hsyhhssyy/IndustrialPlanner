import { describe, expect, it } from "vitest";
import { createRegistryContract } from "@/registry";
import type { BlueprintPlannerManualLayout } from "@/domain/blueprint-planner";
import {
  manualBusCorner, manualBusSegmentRange, manualCanvasBusLines, resolveManualCanvasFrame, resolveManualPortArt, rotateManualCanvasEdge, snapManualPort, visibleManualBusSegments,
} from "@/app/shell/blueprint-planner-manual-frame";

const layout: BlueprintPlannerManualLayout = {
  enabled: true, mode: "recipe", orientation: "fixed", placements: [], facilities: [],
  preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] },
  boundary: { rotation: 0, assignments: [], position: null },
};

describe("预摆画布参照", () => {
  it("同一世界边经过四个视角仍保留逻辑身份", () => {
    const edges = ["bottom", "left", "top", "right"] as const;
    expect(([0, 90, 180, 270] as const).map(rotation => edges.map(edge => rotateManualCanvasEdge(edge, rotation)))).toEqual([
      ["bottom", "left", "top", "right"], ["left", "top", "right", "bottom"],
      ["top", "right", "bottom", "left"], ["right", "bottom", "left", "top"],
    ]);
  });

  it("两类仓库口的素材接口贴图内侧，进出箭头方向相反，并随四向视角一起旋转", () => {
    const registry = createRegistryContract();
    const output = registry.queries.findEntityDefinition("unloader_1")!;
    const input = registry.queries.findEntityDefinition("loader_1")!;
    const expected = {
      top: { output: 0, input: 180, anchor: { x: 1.5, y: .82 } },
      right: { output: 90, input: 270, anchor: { x: .18, y: 1.5 } },
      bottom: { output: 180, input: 0, anchor: { x: 1.5, y: .18 } },
      left: { output: 270, input: 90, anchor: { x: .82, y: 1.5 } },
    } as const;
    for (const physicalEdge of ["top", "right", "bottom", "left"] as const) {
      for (const viewportRotation of [0, 90, 180, 270] as const) {
        const edge = rotateManualCanvasEdge(physicalEdge, viewportRotation);
        const target = expected[edge];
        const pickup = resolveManualPortArt(output, edge)!;
        const stash = resolveManualPortArt(input, edge)!;
        expect(pickup).toMatchObject({ spriteRotation: target.output, arrowRotation: target.output });
        expect(stash).toMatchObject({ spriteRotation: target.input, arrowRotation: target.input });
        for (const art of [pickup, stash]) {
          expect(art.anchor.x).toBeCloseTo(target.anchor.x);
          expect(art.anchor.y).toBeCloseTo(target.anchor.y);
        }
      }
    }
  });

  it("只延展不限轴，设备预览移回和取消后恢复对应占地", () => {
    const limits = { exactBaseLength: 24 };
    const old = { x: 5, y: 4, width: 3, height: 2 };
    const draft = { ...old, x: 6, y: -7 };
    expect(resolveManualCanvasFrame(layout, limits, [draft])).toMatchObject({
      x: { min: 0, max: 24, mode: "fixed" }, y: { min: -9, max: -3, mode: "unlimited" },
    });
    expect(resolveManualCanvasFrame(layout, limits, [old]).y).toEqual({ min: 2, max: 8, mode: "unlimited" });
  });

  it("未锁有限轴只跟随已提交占地，独立预览不能移动参照", () => {
    const placed = { x: 30, y: 4, width: 3, height: 2 };
    const draft = { ...placed, x: -30, y: 15 };
    const frame = resolveManualCanvasFrame(layout, { maxBaseLength: 12 }, [draft], [placed]);
    expect(frame.x).toEqual({ min: 21, max: 33, mode: "max" });
    expect(frame.y).toEqual({ min: 13, max: 19, mode: "unlimited" });
  });

  it("历史左右镜像或竖直底边不交换实际尺寸；双端锁是隐含固定", () => {
    const anchored = { ...layout, boundary: { ...layout.boundary, position: { left: -4, right: 20, base: null } } };
    // AI-CORRECTION 2026-12-02：这是已提交设备，X 在真实锁边内，未锁的 B 可平移参照来包住既有世界格。
    // Original code: const frame = resolveManualCanvasFrame(anchored, { maxSideLength: 28 }, [{ x: 40, y: 40, width: 1, height: 1 }]);
    const placed = Object.freeze({ x: 10, y: 40, width: 1, height: 1 });
    const frame = resolveManualCanvasFrame(anchored, { maxSideLength: 28 }, [placed]);
    expect(frame.x).toEqual({ min: -4, max: 20, mode: "fixed" });
    // 原断言：expect(frame.y).toEqual({ min: 0, max: 28, mode: "max" });
    expect(frame.y).toEqual({ min: 13, max: 41, mode: "max" });
    expect(frame.y.max - frame.y.min).toBe(28);
    expect(placed).toEqual({ x: 10, y: 40, width: 1, height: 1 });
    const leftBase = manualCanvasBusLines(frame, "straight", { base: "left" })[0]!;
    expect(leftBase.point(frame.y.min)).toEqual({ x: -4, y: 13 });
    expect(leftBase.point(frame.y.max)).toEqual({ x: -4, y: 41 });
    expect(manualCanvasBusLines(frame, "straight", { base: "left" })[0]).toMatchObject({ edge: "left", along: frame.y });
    expect(manualCanvasBusLines(frame, "corner", { base: "top", left: "right" }).map(line => line.edge)).toEqual(["top", "right"]);
  });

  it.each([
    [4, -2, 1, 6], [8, 0, 1, 8], [17, -3, 3, 21], [23, 0, 3, 24], [24, 0, 3, 24], [26, -3, 4, 29],
  ])("U形%d格采用完整八格基段并均分外露", (span, start, count, end) => {
    expect(manualBusSegmentRange({ min: 0, max: span }, 8, "center")).toEqual({ start, count, end });
  });

  it("只绘制视口内的完整段，远处的上限和反向切向保持同一段相位", () => {
    expect(visibleManualBusSegments(3, 8, -16, 2, 0, 32)).toEqual({ first: 1, end: 3 });
    const count = 125_000_000_000;
    const lastThree = { first: count - 3, end: count };
    expect(visibleManualBusSegments(count, 8, -(count - 3) * 16, 2, 0, 48)).toEqual(lastThree);
    expect(visibleManualBusSegments(count, 8, count * 16, -2, 0, 48)).toEqual(lastThree);
    expect(visibleManualBusSegments(3, 8, -200, 2, 0, 32)).toEqual({ first: 3, end: 3 });
  });

  it("L形源桩在两条支线外侧并与基段整条共边，镜像仍使用原角", () => {
    const frame = resolveManualCanvasFrame(layout, { exactBaseLength: 24, maxSideLength: 12 }, []);
    const [base, left] = manualCanvasBusLines(frame, "corner", undefined);
    expect(manualBusCorner(base!, left!, { width: 4, height: 4 })).toEqual({
      baseStartsAtCorner: true, sideStartsAtCorner: false, rect: { x: -4, y: 12, width: 4, height: 4 },
    });
    expect(manualBusSegmentRange(left!.along, 8, "end")).toEqual({ start: -4, count: 2, end: 12 });
    const [top, right] = manualCanvasBusLines(frame, "corner", { base: "top", left: "right" });
    expect(manualBusCorner(top!, right!, { width: 4, height: 4 })).toEqual({
      baseStartsAtCorner: false, sideStartsAtCorner: true, rect: { x: 24, y: -4, width: 4, height: 4 },
    });
  });

  it("U形底段对称居中，仓库口贴合法逻辑边不延展参照", () => {
    const frame = resolveManualCanvasFrame(layout, { exactBaseLength: 29, maxSideLength: 12 }, []);
    expect(manualBusSegmentRange(frame.x, 8, "center")).toEqual({ start: -1, count: 4, end: 31 });
    const footprint = { width: 3, height: 1 };
    expect(snapManualPort(frame, "u-shaped", undefined, footprint, { x: 8, y: 11 })).toEqual({
      side: "base", edge: "bottom", rect: { x: 7, y: 11, width: 3, height: 1 },
    });
    expect(snapManualPort(frame, "u-shaped", undefined, footprint, { x: 0, y: 5 })).toEqual({
      side: "left", edge: "left", rect: { x: 0, y: 4, width: 1, height: 3 },
    });
    expect(snapManualPort(frame, "u-shaped", undefined, footprint, { x: 12, y: 6 })).toBeNull();
  });
});
