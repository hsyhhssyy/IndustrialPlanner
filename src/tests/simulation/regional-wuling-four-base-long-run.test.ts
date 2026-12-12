import { describe, expect, it } from "vitest";
import { createRegistryContract } from "@/registry";
import { runRegionalBlueprintSimulation } from "./regional-blueprint-runner";

const TEN_MINUTE_EPOCHS = 1200;

// AI-CORRECTION 2026-10-10: 新增农牧用地后，武陵共有五个基地入口，长跑覆盖全部五基地。
// AI-CORRECTION 2026-11-25: 新增旧水坝建设点后武陵共有六个基地入口，长跑覆盖全部六基地。
// AI-CORRECTION 2026-12-12: 六个正式基地参加联算，武陵草稿箱单独运行。
describe("武陵六基地区域会话 10 分钟长跑", () => {
  it("六个武陵基地在同一会话中推进十分钟", { timeout: 120_000 }, async () => {
    const registry = createRegistryContract();
    const baseIds = registry.baseDefinitions.filter(({ tag, isDraft }) => tag === "武陵" && !isDraft).map(({ id }) => id);
    expect(baseIds).toHaveLength(6);
    const report = await runRegionalBlueprintSimulation({
      registry,
      scenario: {
        name: "wuling-six-base-long-run",
        regionTag: "武陵",
        currentBaseId: baseIds[0]!,
        untilSeconds: 600,
        captureMilliseconds: Array.from({ length: TEN_MINUTE_EPOCHS }, (_, index) => (index + 1) * 500),
        timeoutMs: 110_000,
      },
    });
    expect(report.baseIds).toEqual(baseIds);
    expect(report.captures).toHaveLength(TEN_MINUTE_EPOCHS);
    expect(report.captures.every(capture => capture.committedTickNumber === capture.requestedTickNumber)).toBe(true);
  });
});
