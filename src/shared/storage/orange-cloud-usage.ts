import type { OrangeCloudCollection, OrangeCloudView } from "./orange-cloud-data";

const categories = ["blueprints", "bases", "modules", "canvases", "planning"] as const;
type Category = typeof categories[number];
export type OrangeCloudUsage = Readonly<Record<Category | "unknown" | "available", number>>;

const categoryOf: Record<OrangeCloudCollection, Category> = {
  blueprints: "blueprints", "blueprint-folders": "blueprints", "world-documents": "bases",
  "custom-modules": "modules", "custom-module-folders": "modules",
  "module-canvases": "canvases", "module-canvas-folders": "canvases", "production-planning": "planning",
};

function confirmedBytes(value: number | undefined): bigint {
  return value !== undefined && Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : 0n;
}

/** 使用本次清单内的发布版本与共享索引份额，未知字节由账号实际已用量补足。 */
export function estimateOrangeCloudUsage(view: OrangeCloudView | null,
  quota: { readonly usedBytes: number; readonly remainingBytes: number }): OrangeCloudUsage {
  const weights = { blueprints: 0n, bases: 0n, modules: 0n, canvases: 0n, planning: 0n };
  if (view && view.recordId !== null) {
    for (const asset of Object.values(view.assets)) {
      if (asset.deletedAt !== null || asset.collection.endsWith("-folders") ||
          (asset.collection === "production-planning" && asset.assetId !== "single")) continue;
      weights[categoryOf[asset.collection]] += confirmedBytes(asset.bodyBytes);
    }
    for (const collection of Object.keys(categoryOf) as OrangeCloudCollection[]) {
      weights[categoryOf[collection]] += confirmedBytes(view.indexBytesByCollection?.[collection]);
    }
  }
  const used = BigInt(quota.usedBytes);
  const total = categories.reduce((sum, category) => sum + weights[category], 0n);
  const usage = { blueprints: 0, bases: 0, modules: 0, canvases: 0, planning: 0,
    unknown: Number(total < used ? used - total : 0n), available: quota.remainingBytes };
  let cumulative = 0n;
  let assigned = 0n;
  for (const category of categories) {
    cumulative += weights[category];
    // 累计边界四舍五入，固定分类顺序，最后一个非空类别补齐已用量。
    const boundary = total > used ? (cumulative * used + total / 2n) / total : cumulative;
    usage[category] = Number(boundary - assigned);
    assigned = boundary;
  }
  return usage;
}
