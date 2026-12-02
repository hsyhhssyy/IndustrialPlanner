import { describe, expect, it } from "vitest";

import type { GridPoint, GridRect } from "@/domain/shared/grid";
import { resolveBlueprintLayoutRegions } from "@/shared/geometry/blueprint-layout-regions";

function footprint(rows: readonly string[], startX = 0, startY = 0): GridRect[] {
  return rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === "#"
    ? [{ x: startX + x, y: startY + y, width: 1, height: 1 }]
    : []));
}

function coveredCells(rects: readonly GridRect[]): Set<string> {
  const cells = new Set<string>();
  for (const { x, y, width, height } of rects) {
    for (let dy = 0; dy < height; dy++) {
      for (let dx = 0; dx < width; dx++) {
        const cell = `${x + dx},${y + dy}`;
        expect(cells.has(cell), `同一实例内重复着色 ${cell}`).toBe(false);
        cells.add(cell);
      }
    }
  }
  return cells;
}

function expectLabelAbove(anchor: GridPoint | null, top: GridRect): void {
  expect(anchor).not.toBeNull();
  expect(anchor?.y).toBe(top.y);
  expect(anchor?.x).toBeGreaterThanOrEqual(top.x);
  expect(anchor?.x).toBeLessThanOrEqual(top.x + top.width);
}

describe("多蓝图拼合区域", () => {
  it("仅共边时连通，斜对角相邻的设备不扩展成一块", () => {
    const [diagonal] = resolveBlueprintLayoutRegions([
      { instanceId: "placed", rects: footprint(["#.", ".#"], -6, -2) },
    ]);
    const [edge] = resolveBlueprintLayoutRegions([
      { instanceId: "placed", rects: footprint(["##"], -6, -2) },
    ]);

    expect(coveredCells(diagonal!.rects)).toEqual(new Set(["-6,-2", "-5,-1"]));
    expectLabelAbove(diagonal!.labelAnchor, diagonal!.labelAnchor!.y === -2
      ? { x: -6, y: -2, width: 1, height: 1 }
      : { x: -5, y: -1, width: 1, height: 1 });
    expect(coveredCells(edge!.rects)).toEqual(new Set(["-6,-2", "-5,-2"]));
    expectLabelAbove(edge!.labelAnchor, { x: -6, y: -2, width: 2, height: 1 });
  });

  it("拉直右侧缺口，同时绕开另一蓝图伸入外接矩形的设备", () => {
    const border = { instanceId: "border", rects: footprint(["##", "#.", "##"]) };
    const [clear] = resolveBlueprintLayoutRegions([border]);
    const [blocked, inlet] = resolveBlueprintLayoutRegions([
      border,
      { instanceId: "inlet", rects: [{ x: 1, y: 1, width: 2, height: 1 }] },
    ]);

    expect(coveredCells(clear!.rects)).toEqual(coveredCells(footprint(["##", "##", "##"])));
    expect(coveredCells(blocked!.rects)).toEqual(coveredCells(border.rects));
    expect(coveredCells(inlet!.rects)).toEqual(new Set(["1,1", "2,1"]));
  });

  it("填满可用的内部孔洞，并保留另一实例在孔洞中的原始占格", () => {
    const ring = ["###", "#.#", "###"];
    const [border, inlet] = resolveBlueprintLayoutRegions([
      { instanceId: "border", rects: [...footprint(ring), ...footprint(ring, 5)] },
      { instanceId: "inlet", rects: [{ x: 6, y: 1, width: 1, height: 1 }] },
    ]);

    expect(coveredCells(border!.rects)).toEqual(coveredCells([
      ...footprint(["###", "###", "###"]), ...footprint(ring, 5),
    ]));
    expect(coveredCells(inlet!.rects)).toEqual(new Set(["6,1"]));
  });

  it("空格的争用结果可复现且每格独占，初始重叠则在两块面积内均保留", () => {
    const left: GridRect[] = [];
    const right: GridRect[] = [];
    const contested = new Set<string>();
    for (let x = 0; x < 160; x += 10) {
      left.push(...footprint(["###.", "#...", "###."], x));
      right.push(...footprint([".###", "...#", ".###"], x));
      contested.add(`${x + 1},1`);
      contested.add(`${x + 2},1`);
    }
    const input = [{ instanceId: "left", rects: left }, { instanceId: "right", rects: right }];
    const resolved = resolveBlueprintLayoutRegions(input);
    expect(resolveBlueprintLayoutRegions(input)).toEqual(resolved);
    const reversed = resolveBlueprintLayoutRegions([...input].reverse());
    const contenders = [];
    for (const configured of input) {
      const actual = resolved.find(region => region.instanceId === configured.instanceId)!;
      const original = coveredCells(configured.rects);
      const final = coveredCells(actual.rects);
      expect(coveredCells(reversed.find(region => region.instanceId === configured.instanceId)!.rects)).toEqual(final);
      for (const cell of original) expect(final.has(cell), cell).toBe(true);
      const added = [...final].filter(cell => !original.has(cell));
      expect(added.length).toBeGreaterThan(0);
      expect(added.every(cell => contested.has(cell))).toBe(true);
      contenders.push(added);
    }

    const awarded = contenders.flat();
    expect(awarded).toHaveLength(contested.size);
    expect(new Set(awarded)).toEqual(contested);
  });

  it("标签采最终格数最多的组件，即使另一块原始格数和外接矩形更大", () => {
    const staircase = footprint(["##.....", ".##....", "..##...", "...##..", "....##.", ".....##", "......#"]);
    const ring = footprint(["####", "#..#", "#..#", "####"], 22, 11);
    expect(staircase).toHaveLength(13);
    expect(ring).toHaveLength(12);
    const [region] = resolveBlueprintLayoutRegions([{ instanceId: "placed", rects: [...staircase, ...ring] }]);

    expect(coveredCells(region!.rects)).toEqual(coveredCells([
      ...staircase, { x: 22, y: 11, width: 4, height: 4 },
    ]));
    expectLabelAbove(region!.labelAnchor, { x: 22, y: 11, width: 4, height: 1 });
  });

  it("有两块并列最大时仍只有一个来自较大色块的锚点，空实例没有锚点", () => {
    const [tied, empty] = resolveBlueprintLayoutRegions([
      { instanceId: "tied", rects: [
        { x: 0, y: -4, width: 2, height: 2 },
        { x: 3, y: 8, width: 4, height: 1 },
        { x: 12, y: -9, width: 1, height: 1 },
      ] },
      { instanceId: "empty", rects: [] },
    ]);

    expect(coveredCells(tied!.rects).size).toBe(9);
    expectLabelAbove(tied!.labelAnchor, tied!.labelAnchor!.y === -4
      ? { x: 0, y: -4, width: 2, height: 1 }
      : { x: 3, y: 8, width: 4, height: 1 });
    expect(empty).toMatchObject({ rects: [], labelAnchor: null });
  });
});
