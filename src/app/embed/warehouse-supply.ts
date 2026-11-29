import type { CacheLinkEndpointDefinition, WorldDocument } from "@/domain/document/world-document";
import { INSPECTOR_TYPE } from "@/domain/registry/types/entity-inspector";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { ItemDomainFlag } from "@/domain/shared/item-domain-flags";
import { isItemAvailableByActivity } from "@/shared/registry/activity-availability";
import { isLocalSlotLink } from "@/shared/slot-link";

function slotKey(endpoint: CacheLinkEndpointDefinition): string {
  return JSON.stringify([endpoint.entityId, endpoint.storageSlotGroupId, endpoint.slotId]);
}

function isWarehouseEntity(entityId: string): boolean {
  return entityId === "warehouse" || entityId.startsWith("warehouse:");
}

export function applyEmbedWarehouseSupply(
  document: WorldDocument,
  registry: RegistryContract,
  activeActivityIds: readonly string[] = [],
): WorldDocument {
  const definition = registry.queries.findEntityDefinition("unloader_1");
  if (!definition) return document;

  const pickupSlots = new Map(definition.storageSlotGroups.flatMap((group, groupIndex) => {
    const outputs = definition.portStorageBindings.some(binding => binding.storageSlotGroupId === group.id
      && definition.portGroups.some(port => port.id === binding.portGroupId && port.direction !== "input"));
    if (!outputs) return [];
    const inspectors = definition.inspectors.filter(inspector => inspector.type === INSPECTOR_TYPE.warehouseItemLink);
    return group.slots.flatMap((slot, slotIndex) =>
      !inspectors.some(inspector => inspector.slotGroupIds.includes(group.id)
        && (!inspector.slotIds?.length || inspector.slotIds.includes(slot.id))) ? []
        : [[JSON.stringify([group.id, slot.id]), {
          slot, path: `storageSlotGroups[${groupIndex}].slots[${slotIndex}]`,
        }] as const]);
  }));

  // share-all 只沿源槽指向目标槽代理库存。入向引用和只共享容量的链接不改变取货口的货源。
  const stockTargets = new Map<string, Set<string>>();
  for (const link of document.slotLinks) {
    if (link.linkType !== "share-all" || !isLocalSlotLink(link, document.baseId)
      || document.entities[link.source.entityId]?.definitionId !== definition.id) continue;
    const key = slotKey(link.source);
    const targets = stockTargets.get(key) ?? new Set<string>();
    const target = isWarehouseEntity(link.target.entityId) ? { ...link.target, entityId: "warehouse" } : link.target;
    targets.add(slotKey(target));
    stockTargets.set(key, targets);
  }

  let entities: WorldDocument["entities"] | undefined;
  for (const link of document.slotLinks) {
    const { source, target } = link;
    if (link.linkType !== "share-all" || !isLocalSlotLink(link, document.baseId)
      || target.storageSlotGroupId !== "warehouse"
      || !isWarehouseEntity(target.entityId)
      || stockTargets.get(slotKey(source))?.size !== 1) continue;

    const entity = (entities ?? document.entities)[source.entityId];
    const pickup = pickupSlots.get(JSON.stringify([source.storageSlotGroupId, source.slotId]));
    const item = registry.queries.findItemDefinition(target.slotId);
    if (entity?.definitionId !== definition.id || !pickup || !item
      || registry.queries.resolveItemDomain(item.id) !== ItemDomainFlag.Solid
      || !isItemAvailableByActivity(item, activeActivityIds)
      // 和工作台的无限按钮一致：自然资源由地区供给策略控制。
      || item.tags.includes("自然资源")) continue;

    const flag = `${pickup.path}.ignoreStock`;
    const lockKey = `${pickup.path}.lock`;
    const lock = Object.hasOwn(entity.config, lockKey) ? entity.config[lockKey] : pickup.slot.lock;
    if ((lock !== null && lock !== item.id) || entity.config[flag] === true) continue;

    entities ??= { ...document.entities };
    entities[entity.id] = { ...entity, config: { ...entity.config, [flag]: true } };
  }
  return entities === undefined ? document : { ...document, entities };
}
