import type {
  SimulationEngineKind,
  SimulationState,
} from "./types/simulation-types";
import type { SimulationAction } from "./simulation-action";
import type { SimulationQuery } from "./simulation-query";

export interface SimulationContract {
  /** 当前引擎提供的顶栏倍速档位。 */
  readonly speedOptions?: readonly number[];
  readonly engineKind: SimulationEngineKind | null;
  readonly state: SimulationState;
  
  queries: SimulationQuery;
  actions: SimulationAction;
}
