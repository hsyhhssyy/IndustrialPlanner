import type { WorldDocument } from "@/domain/document/world-document";
import type { SimulationBlueprintScene } from "@/domain/simulation/types/simulation-blueprint-types";

export function applySimulationScene(
  document: WorldDocument,
  { externalEntities, externalSlotLinks }: Pick<SimulationBlueprintScene, "externalEntities" | "externalSlotLinks">,
): WorldDocument {
  if (externalEntities.length === 0 && externalSlotLinks.length === 0) return document;

  const entities = { ...document.entities };
  const entityOrder = [...document.entityOrder];
  for (const entity of externalEntities) {
    if (Object.hasOwn(entities, entity.id)) {
      throw new Error(`Duplicate simulation scene entity: ${entity.id}`);
    }
    Object.defineProperty(entities, entity.id, { value: entity, enumerable: true, configurable: true, writable: true });
    entityOrder.push(entity.id);
  }

  const linkIds = new Set(document.slotLinks.map(link => link.id));
  for (const link of externalSlotLinks) {
    if (linkIds.has(link.id)) throw new Error(`Duplicate simulation scene slot link: ${link.id}`);
    linkIds.add(link.id);
  }
  return { ...document, entities, entityOrder, slotLinks: [...document.slotLinks, ...externalSlotLinks] };
}
