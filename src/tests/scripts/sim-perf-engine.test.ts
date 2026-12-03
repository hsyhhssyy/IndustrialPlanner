import { describe, expect, it } from "vitest";

import { requirePerformanceEngineKind } from "../../../scripts/perf/sim-perf-engine";

describe("仿真性能测试引擎选择", () => {
  it("接受显式指定的 Factorio Dense 引擎", () => {
    expect(requirePerformanceEngineKind("factorio-dense")).toBe("factorio-dense");
  });

  it.each([undefined, "", "dense", "legacy", "dense-v2", "unknown"])("拒绝缺失或无效的引擎 %s，不静默回退", (configured) => {
    expect(() => requirePerformanceEngineKind(configured)).toThrow("SIMULATION_TEST_ENGINE");
  });
});
