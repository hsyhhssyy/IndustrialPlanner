import { CHEAT_SOURCE_STORAGE_GROUP_ID } from "@/shared/cheat-source";
import type { WorldEntity } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { SimulationRuntimeSlotPatch } from "@/domain/simulation/types/simulation-types";
import type { GridEdge, GridPoint } from "@/domain/shared/grid";
import { ItemDomainFlag } from "@/domain/shared/item-domain-flags";

const DEFINITIONS_BY_DOMAIN = new Map<ItemDomainFlag, string>([
  [ItemDomainFlag.Liquid, "cheat_infinite_liquid"],
  [ItemDomainFlag.Gas, "cheat_infinite_gas"],
]);

export type FluidSupplyDomain = typeof ItemDomainFlag.Liquid | typeof ItemDomainFlag.Gas;
const SOURCE_GROUP = CHEAT_SOURCE_STORAGE_GROUP_ID;

export class FluidSupplyLayoutError extends Error {}

export function findInfiniteFluidSourceDefinition(registry: RegistryContract, domain: FluidSupplyDomain) {
  const definitionId = DEFINITIONS_BY_DOMAIN.get(domain);
  return definitionId === undefined ? null : registry.queries.findEntityDefinition(definitionId);
}

export function resolveFluidSupplyDomain(registry: RegistryContract, itemId: string | null): FluidSupplyDomain | null {
  const domain = itemId === null ? null : registry.queries.resolveItemDomain(itemId);
  return domain !== null && DEFINITIONS_BY_DOMAIN.has(domain) ? domain : null;
}

export function createInfiniteFluidSource(
  registry: RegistryContract, id: string, domain: FluidSupplyDomain, position: GridPoint, outputEdge: GridEdge | null,
) {
  const definitionId = DEFINITIONS_BY_DOMAIN.get(domain);
  if (definitionId === undefined) throw new FluidSupplyLayoutError(`不支持的外接供料域：${domain}`);
  const definition = registry.queries.findEntityDefinition(definitionId);
  if (definition === null || definition.footprint.width !== 1 || definition.footprint.height !== 1) {
    throw new FluidSupplyLayoutError(`外接供料所需的设备不可用：${definitionId}`);
  }
  const groupIndex = definition.storageSlotGroups.findIndex(group => group.id === SOURCE_GROUP);
  const group = definition.storageSlotGroups[groupIndex];
  const slot = group?.slots[0];
  if (group === undefined || slot === undefined || group.slots.length !== 1
    || ((slot.itemFilterType ?? group.kind) & domain) === 0 || slot.capacity <= 0 || slot.lock !== null) {
    throw new FluidSupplyLayoutError(`外接供料设备缺少相容的输出槽：${definitionId}`);
  }

  const config: WorldEntity["config"] = {};
  let outputCount = 0;
  for (const [groupIndex, portGroup] of definition.portGroups.entries()) {
    const boundToSource = definition.portStorageBindings.some(binding =>
      binding.portGroupId === portGroup.id && binding.storageSlotGroupId === SOURCE_GROUP);
    for (const [portIndex, port] of portGroup.ports.entries()) {
      if (portGroup.direction === "output" && portGroup.isPipe && boundToSource && port.edge === outputEdge) {
        outputCount += 1;
      } else {
        // 无限设备的四个进料口会销毁来料；嵌入场景只允许指定的出料边接触现有管网。
        // AI-CORRECTION 2026-12-10: 玩家设备改名为产物源，四路销毁及场景接入规则继续适用。
        config[`portGroups[${groupIndex}].ports[${portIndex}].acceptRule`] = { base: { kind: "none" }, exclude: [] };
      }
    }
  }
  if (outputEdge !== null && outputCount !== 1) {
    throw new FluidSupplyLayoutError(`外接供料设备缺少指定方向的唯一管道输出：${definitionId}`);
  }
  const slotPath = `storageSlotGroups[${groupIndex}].slots[0]`;
  return {
    domain,
    entity(itemId: string | null): WorldEntity {
      return { id, definitionId, position, rotation: 0, tags: [], config: {
        ...config,
        [`${slotPath}.initialItemType`]: itemId,
        [`${slotPath}.initialCount`]: 0,
        [`${slotPath}.ignoreStock`]: false,
      } };
    },
    patch(itemType: string | null): SimulationRuntimeSlotPatch {
      return { entityId: id, storageGroupId: SOURCE_GROUP, slotId: slot.id,
        itemType, count: itemType === null ? 0 : slot.capacity, ignoreStock: false };
    },
  };
}
