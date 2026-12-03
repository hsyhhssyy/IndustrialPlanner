import type { SimulationBlueprintRunRequest, SimulationBlueprintRunReport, SimulationEngineKind } from "@/domain/simulation";

export type BlueprintWorkerRequest = {
  readonly type: "run-blueprint";
  readonly request: SimulationBlueprintRunRequest;
  readonly engineKind: SimulationEngineKind;
  readonly factorioDenseTickRate?: 2 | 4;
} | { readonly type: "cancel-blueprint" };

export type BlueprintWorkerResponse = {
  readonly type: "blueprint-completed";
  readonly report: SimulationBlueprintRunReport;
} | {
  readonly type: "blueprint-rejected";
  readonly message: string;
};
