import type { WorldEntity } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import type { RecipeDefinition } from "@/domain/registry/types/recipe-definition";
import type { GridEdge } from "@/domain/shared/grid";
import type { DirectPort } from "@/shared/port-connections";

export interface SupplyPort extends DirectPort {
  readonly edge: GridEdge;
  readonly groups: readonly string[];
  readonly allowed: ReadonlySet<string>;
  readonly selectedItemId: string | null;
  readonly admissionItemId?: string | null;
}

export interface SupplyDevice {
  readonly entity: WorldEntity;
  readonly definition: EntityDefinition;
  readonly ports: readonly SupplyPort[];
  readonly recipes: ReadonlyMap<string, readonly RecipeDefinition[]>;
}

export interface SupplyNetwork {
  readonly devices: ReadonlyMap<string, SupplyDevice>;
  readonly next: ReadonlyMap<SupplyPort, readonly SupplyPort[]>;
  readonly previous: ReadonlyMap<SupplyPort, readonly SupplyPort[]>;
  readonly incoming: ReadonlySet<SupplyPort>;
  readonly registry: RegistryContract;
  isLogistics(deviceId: string): boolean;
  isOpenSupplyPort(port: SupplyPort): boolean;
  groupAccepts(device: SupplyDevice, groupId: string, itemId: string): boolean;
  groupHasConfiguredSupply(device: SupplyDevice, groupId: string): boolean;
}
