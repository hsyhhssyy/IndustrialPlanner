import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BlueprintPlannerDimensionGuides } from "@/app/shell/blueprint-planner-dimension-guides";
import { resolveManualCanvasFrame } from "@/app/shell/blueprint-planner-manual-frame";
import { plannerDimensionMode, PlannerWizardDraft } from "@/app/shell/blueprint-planner-wizard-state";
import type { BlueprintPlannerManualLayout, BlueprintPlannerOptions } from "@/domain/blueprint-planner";
import { createAppTestWorkspace } from "../helpers/app-test-workspace";

const shapeCases = [
  { shape: "straight", base: "bottom", busEdges: ["bottom"] },
  { shape: "corner", base: "bottom", busEdges: ["bottom", "left"] },
  { shape: "u-shaped", base: "bottom", busEdges: ["bottom", "left", "right"] },
] as const;

const modes = [
  { input: "none", scene: "unlimited", a: 16, b: 24 },
  { input: "max", scene: "max", a: 32, b: 17 },
  { input: "exact", scene: "fixed", a: 23, b: 23 },
] as const;

const layout: BlueprintPlannerManualLayout = {
  enabled: true, mode: "recipe", orientation: "free", placements: [], facilities: [],
  preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] },
  boundary: { rotation: null, assignments: [], position: null },
};

describe.each(shapeCases)("高级画布 $shape", ({ shape, base, busEdges }) => {
  it.each(modes.flatMap(a => modes.map(b => ({ a, b }))))("A $a.scene × B $b.scene", ({ a, b }) => {
    const dimensionMode = plannerDimensionMode(true, shape);
    let limits: BlueprintPlannerOptions["dimensionLimits"];
    const draft = new PlannerWizardDraft(options => { limits = options.dimensionLimits; });
    draft.setAxisMode("base", a.input);
    draft.setAxisMode("side", b.input);
    if (a.input !== "none") draft.setAxisValue("base", String(a.a));
    if (b.input !== "none") draft.setAxisValue("side", String(b.b));

    if (a.input === "exact" && b.input === "exact") {
      expect(draft.isDimensionsValid(dimensionMode)).toBe(false);
      return;
    }
    expect(draft.isDimensionsValid(dimensionMode)).toBe(true);
    assertManualCanvasMatrix(shape, base, busEdges, a, b, limits);
  });
});

it("旧 U 形顶边的两支从顶侧接驳，余段延伸至底侧开放端", () => {
  assertManualCanvasMatrix("u-shaped", "top", ["top", "left", "right"], modes[2], modes[1],
    { exactBaseLength: 23, maxSideLength: 17 });
});

function assertManualCanvasMatrix(shape: BlueprintPlannerOptions["warehouseBus"], base: "top" | "bottom",
  busEdges: readonly string[], a: (typeof modes)[number], b: (typeof modes)[number],
  limits: BlueprintPlannerOptions["dimensionLimits"]): void {
  const { app, workspace } = createAppTestWorkspace();
  try {
    const canvas = app.mainCanvas;
    canvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 8192, height: 8192 });
    canvas.view.actions.setViewportDisplayRotation(0);
    const pixelsPerCell = canvas.view.state.gridCellPixelSize;
    // 12×20 格占地另加四格，分别得到不限轴的 16×24 格参照。
    const canvasLayout = { ...layout, boundary: { ...layout.boundary, busEdges: { base } } };
    const frame = resolveManualCanvasFrame(canvasLayout, limits, [{ x: 4, y: 5, width: 12, height: 20 }]);
    const markup = renderToStaticMarkup(<BlueprintPlannerDimensionGuides frame={frame} layout={canvasLayout}
      shape={shape} canvas={canvas} ports={[]} registry={workspace.registry} />);
    const svg = new DOMParser().parseFromString(markup, "text/html");
    const lines = [...svg.querySelectorAll("[data-dimension-guides] line")];
    const segments = [...svg.querySelectorAll("[data-bus-role]")];
    expect(lines).toHaveLength(4);
    expect(new Set(lines.map(line => line.getAttribute("data-edge")))).toEqual(new Set(["top", "right", "bottom", "left"]));
    expect(new Set(segments.map(segment => segment.getAttribute("data-edge")))).toEqual(new Set(busEdges));

    for (const line of lines) {
      const edge = line.getAttribute("data-edge");
      const horizontal = edge === "top" || edge === "bottom";
      const span = Math.hypot(Number(line.getAttribute("x2")) - Number(line.getAttribute("x1")),
        Number(line.getAttribute("y2")) - Number(line.getAttribute("y1"))) / pixelsPerCell;
      const along = horizontal ? a.a : b.b;
      expect(span).toBeCloseTo(along);
      expect(line.getAttribute("data-mode")).toBe(horizontal ? b.scene : a.scene);
      const row = segments.filter(segment => segment.getAttribute("data-edge") === edge);
      if (!busEdges.some(busEdge => busEdge === edge)) continue;
      const count = Math.ceil(along / 8);
      const overhang = count * 8 - along;
      expect(row).toHaveLength(count);
      const axis = horizontal ? "x" : "y";
      const anchors = row.map(segment => {
        expect(segment.getAttribute("data-mode")).toBe(horizontal ? a.scene : b.scene);
        expect(segment.getAttribute("data-length")).toBe("8");
        const [, , tangentX, tangentY, x, y] = segment.getAttribute("transform")!.slice(7, -1).split(" ").map(Number);
        expect([tangentX, tangentY]).toEqual(horizontal ? [pixelsPerCell, 0] : [0, pixelsPerCell]);
        return (horizontal ? x : y)!;
      }).sort((left, right) => left - right);
      const referenceStart = Number(line.getAttribute(axis + "1"));
      const outsideStart = horizontal && shape === "u-shaped" ? Math.floor(overhang / 2)
        : !horizontal && base === "bottom" ? overhang : 0;
      anchors.forEach((anchor, index) => expect(anchor).toBeCloseTo(referenceStart + (index * 8 - outsideStart) * pixelsPerCell));
      if (!horizontal) {
        const lastEnd = anchors[anchors.length - 1]! + 8 * pixelsPerCell;
        const referenceEnd = Number(line.getAttribute("y2"));
        expect(base === "bottom" ? lastEnd : anchors[0]).toBeCloseTo(base === "bottom" ? referenceEnd : referenceStart);
      }
    }
    expect(svg.querySelectorAll("[data-bus-source]")).toHaveLength(shape === "corner" ? 1 : 0);
  } finally {
    app.dispose();
  }
}
