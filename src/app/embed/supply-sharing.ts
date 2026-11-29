import type { WorldDocument } from "@/domain/document/world-document";
import { createStableJsonHash } from "@/shared/storage/hash-utils";
import type { BlueprintEmbedOptions } from "./blueprint-source";

export type EmbedSupplySelection =
  | { kind: "fluid"; entityId: string; portId: string; itemId: string | null }
  | { kind: "plant"; entityId: string; itemId: string };

type EmbedShareTarget = {
  entityId: string;
  itemIds: readonly string[];
} & (
  | { kind: "fluid"; portId: string; status: "automatic" | "ambiguous" }
  | { kind: "plant" }
);

type SupplyAddress = readonly [kind: "fluid" | "plant", instance: number, sourceId: string, portId: string | null];
type SupplyRecord = readonly [...SupplyAddress, itemId: string | null];

const QUERY_KEY = "supply";
const MAX_QUERY_LENGTH = 16_384;
const MAX_SELECTIONS = 256;
const MAX_ID_LENGTH = 512;

export function getEmbedSupplyKey(target: Pick<EmbedSupplySelection, "kind" | "entityId"> & { portId?: string }): string {
  return JSON.stringify([target.kind, target.entityId, target.portId ?? null]);
}

export function createEmbedSupplySharing({
  document,
  options,
  targets,
  href,
}: {
  document: Pick<WorldDocument, "baseId" | "entities" | "entityOrder" | "slotLinks">;
  options: BlueprintEmbedOptions;
  targets: readonly EmbedShareTarget[];
  href: string;
}) {
  const sources = options.layout ?? [{ url: options.blueprintUrl }];
  const signature = createStableJsonHash({
    sources, baseId: document.baseId,
    entities: document.entityOrder.map(id => document.entities[id]),
    links: document.slotLinks,
  });
  const addresses = new Map<string, SupplyAddress>();
  const targetsByAddress = new Map<string, EmbedShareTarget>();
  for (const target of targets) {
    if (target.kind === "fluid" && target.status !== "ambiguous") continue;
    const match = options.layout ? /^embed-(\d+):(.+)$/s.exec(target.entityId) : null;
    if (options.layout && match === null) continue;
    const address: SupplyAddress = [target.kind, match ? Number(match[1]) : 1, match?.[2] ?? target.entityId,
      target.kind === "fluid" ? target.portId : null];
    addresses.set(getEmbedSupplyKey(target), address);
    targetsByAddress.set(JSON.stringify(address), target);
  }

  const initialUrl = new URL(href);
  const values = initialUrl.searchParams.getAll(QUERY_KEY);
  const initialSelections: EmbedSupplySelection[] = [];
  let rejectedOverrides = values.length > 1;
  if (values.length === 1) {
    try {
      const encoded = values[0]!;
      if (encoded.length > MAX_QUERY_LENGTH) throw new Error();
      const payload: unknown = JSON.parse(encoded);
      if (!Array.isArray(payload) || payload.length !== 3 || payload[0] !== 1 || payload[1] !== signature
        || !Array.isArray(payload[2]) || payload[2].length > MAX_SELECTIONS) throw new Error();
      const resolved = new Map<string, EmbedSupplySelection | null>();
      for (const record of payload[2] as unknown[]) {
        if (!Array.isArray(record) || record.length !== 5) {
          rejectedOverrides = true;
          continue;
        }
        const [kind, instance, sourceId, portId, itemId] = record as unknown[];
        if ((kind !== "plant" && kind !== "fluid")
          || typeof instance !== "number" || !Number.isSafeInteger(instance) || instance < 1 || instance > sources.length
          || !validId(sourceId) || (kind === "fluid" ? !validId(portId) : portId !== null)) {
          rejectedOverrides = true;
          continue;
        }
        const key = JSON.stringify([kind, instance, sourceId, portId]);
        const target = targetsByAddress.get(key);
        if (!target || resolved.has(key) || (itemId !== null && (!validId(itemId) || !target.itemIds.includes(itemId)))
          || (target.kind === "plant" && itemId === null)) {
          rejectedOverrides = true;
          resolved.set(key, null);
          continue;
        }
        if (target.kind === "fluid") {
          resolved.set(key, { kind: "fluid", entityId: target.entityId, portId: target.portId, itemId: itemId as string | null });
        } else {
          resolved.set(key, { kind: "plant", entityId: target.entityId, itemId: itemId as string });
        }
      }
      initialSelections.push(...[...resolved.values()].filter(selection => selection !== null));
    } catch {
      // 格式版本或布局不可信时，无法确认任何目标仍属于原文件。
      rejectedOverrides = true;
    }
  }

  function createUrl(selections: readonly EmbedSupplySelection[], currentHref: string = initialUrl.href): URL {
    const url = new URL(currentHref);
    if (selections.length === 0) {
      url.searchParams.delete(QUERY_KEY);
      return url;
    }
    if (selections.length > MAX_SELECTIONS) throw new RangeError();
    const records: SupplyRecord[] = selections.map(selection => {
      const address = addresses.get(getEmbedSupplyKey(selection));
      if (!address || !validId(address[2]) || (address[3] !== null && !validId(address[3]))
        || (selection.itemId !== null && !validId(selection.itemId))) throw new RangeError();
      return [...address, selection.itemId];
    });
    const payload = JSON.stringify([1, signature, records]);
    if (payload.length > MAX_QUERY_LENGTH) throw new RangeError();
    url.searchParams.set(QUERY_KEY, payload);
    return url;
  }

  return { initialSelections, rejectedOverrides, createUrl };
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH;
}
