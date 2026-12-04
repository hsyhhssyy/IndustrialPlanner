import type { WorldDocument } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { SimulationContract } from "@/domain/simulation/simulation-contract";
import type { BlueprintEmbedOptions } from "./blueprint-source";
import { analyzeEmbedSupply, type EmbedFluidSupplyTarget, type EmbedPlantSupplyTarget } from "./supply-analysis";
import { prepareEmbedSupply } from "./supply-runtime";
import { createEmbedSupplySharing, getEmbedSupplyKey, type EmbedSupplySelection } from "./supply-sharing";

export type EmbedInteractiveSupplyTarget = EmbedFluidSupplyTarget | EmbedPlantSupplyTarget;

export interface BlueprintEmbedSupply {
  readonly targets: readonly EmbedInteractiveSupplyTarget[];
  readonly initialSelections: readonly EmbedSupplySelection[];
  readonly rejectedOverrides: boolean;
  createUrl(selections: readonly EmbedSupplySelection[], currentHref?: string): URL;
  apply(target: EmbedInteractiveSupplyTarget, itemId: string | null | undefined): Promise<void>;
  onUrlChanged?(url: string): void;
}

export function createBlueprintEmbedSupplySession({
  document, registry, options, activeActivityIds, href,
}: {
  document: WorldDocument;
  registry: RegistryContract;
  options: BlueprintEmbedOptions;
  activeActivityIds: readonly string[];
  href: string;
}) {
  const analysis = analyzeEmbedSupply(document, registry, activeActivityIds);
  let targets: readonly EmbedInteractiveSupplyTarget[] = [...analysis.fluid, ...analysis.plants];
  let layoutChanged = false;
  const originalTargets = new Map(targets.map(target => [getEmbedSupplyKey(target), target]));
  const sharing = createEmbedSupplySharing({ document, options, targets, href });
  const initialOverrides = new Map(sharing.initialSelections.map(selection => [getEmbedSupplyKey(selection), selection.itemId]));
  const { controller, rejectedInitialFluidSelections } = prepareEmbedSupply(document, registry, analysis, initialOverrides, activeActivityIds);
  const initialSelections = sharing.initialSelections.filter(selection =>
    selection.kind !== "fluid" || !rejectedInitialFluidSelections.has(getEmbedSupplyKey(selection)));

  function readCurrentSelections(): readonly EmbedSupplySelection[] {
    return targets.flatMap<EmbedSupplySelection>(target => {
      const itemId = controller.getSelection(target);
      if (itemId === undefined) return [];
      if (target.kind === "fluid") return [{ kind: "fluid", entityId: target.entityId, portId: target.portId, itemId }];
      return itemId === null ? [] : [{ kind: "plant", entityId: target.entityId, itemId }];
    });
  }

  return {
    prepareSimulationDocument: controller.getSimulationInput,
    replaceDocument(next: WorldDocument) {
      const updated = analyzeEmbedSupply(next, registry, activeActivityIds);
      controller.replaceDocument(next, updated);
      targets = [...updated.fluid, ...updated.plants];
      layoutChanged = true;
    },
    bind(simulation: SimulationContract, onUrlChanged?: (url: string) => void): BlueprintEmbedSupply {
      return {
        targets, onUrlChanged,
        initialSelections: layoutChanged ? readCurrentSelections() : initialSelections,
        rejectedOverrides: sharing.rejectedOverrides || rejectedInitialFluidSelections.size > 0,
        createUrl(selections, currentHref) {
          // 供料链接仍重开原清单，移动后仅在新位置出现的目标由当前会话使用。
          return sharing.createUrl(layoutChanged ? selections.filter(selection => {
            const target = originalTargets.get(getEmbedSupplyKey(selection));
            return target !== undefined && (target.kind === "plant" || target.status === "ambiguous")
              && (selection.itemId === null || target.itemIds.includes(selection.itemId));
          }) : selections, currentHref);
        },
        apply: async (target, itemId) => {
          if (target.kind === "fluid") await controller.applyFluid(simulation, target, itemId);
          else if (typeof itemId === "string") await controller.applyPlant(simulation, target, itemId);
        },
      };
    },
  };
}
