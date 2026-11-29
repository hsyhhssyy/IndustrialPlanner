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
  const targets: readonly EmbedInteractiveSupplyTarget[] = [...analysis.fluid, ...analysis.plants];
  const sharing = createEmbedSupplySharing({ document, options, targets, href });
  const initialOverrides = new Map(sharing.initialSelections.map(selection => [getEmbedSupplyKey(selection), selection.itemId]));
  const { controller, rejectedInitialFluidSelections } = prepareEmbedSupply(document, registry, analysis, initialOverrides, activeActivityIds);
  const initialSelections = sharing.initialSelections.filter(selection =>
    selection.kind !== "fluid" || !rejectedInitialFluidSelections.has(getEmbedSupplyKey(selection)));

  return {
    prepareSimulationDocument: controller.getSimulationInput,
    bind(simulation: SimulationContract, onUrlChanged?: (url: string) => void): BlueprintEmbedSupply {
      return {
        ...sharing, targets, onUrlChanged,
        initialSelections,
        rejectedOverrides: sharing.rejectedOverrides || rejectedInitialFluidSelections.size > 0,
        apply: async (target, itemId) => {
          if (target.kind === "fluid") await controller.applyFluid(simulation, target, itemId);
          else if (typeof itemId === "string") await controller.applyPlant(simulation, target, itemId);
        },
      };
    },
  };
}
