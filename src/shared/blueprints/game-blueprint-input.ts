const GAME_FORMAT = "akeblueprint/1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readGameBlueprintInput(input: unknown): {
  data: unknown;
  field: string;
  fallbackName?: unknown;
} | undefined {
  if (!isRecord(input)) return undefined;
  if (input.format === GAME_FORMAT) {
    return { data: input.blue_print_data, field: "blue_print_data", fallbackName: input.blueprint_name };
  }
  if (input.format !== undefined) return undefined;

  // 游戏蓝图裸正文。
  if ("bp_size" in input && "nodes" in input) return { data: input, field: "root" };

  // AKE蓝图站格式只读取已就绪的单图预览正文。
  // AI-CORRECTION 2026-11-29：转换预览也会返回仅含 blueprint 的无状态对象，两种形式共用正文校验。
  if (input.status !== "preview_ready") {
    const keys = Object.keys(input);
    if (input.status !== undefined || keys.length !== 1 || keys[0] !== "blueprint") return undefined;
  }
  const data = input.blueprint;
  if (!isRecord(data) || data.format !== undefined || !isRecord(data.bp_size) || !Array.isArray(data.nodes)) {
    return undefined;
  }

  return { data, field: "blueprint" };
}
