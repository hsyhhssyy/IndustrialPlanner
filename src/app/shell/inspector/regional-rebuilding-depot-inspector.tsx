import type { AppHost } from "@/app/host";
import { cm } from "@/app/shell/shared";
import { INSPECTOR_TYPE } from "@/domain/registry/types/entity-inspector";
import type { SimulationQuery } from "@/domain/simulation/simulation-query";
import { WULING_REBUILDING_DEPOT } from "@/shared/regional-rebuilding-depot";

import { InspectorCollapsiblePanel } from "./inspector-collapsible-panel";
import styles from "./inspector.module.scss";

export type RegionalRebuildingDepotInventory = ReturnType<SimulationQuery["getRegionalRebuildingDepotInventory"]>;

export function RegionalRebuildingDepotInspector({
  appHost,
  inventory,
  simulationActive,
  translate,
}: {
  readonly appHost: AppHost;
  readonly inventory: RegionalRebuildingDepotInventory;
  readonly simulationActive: boolean;
  readonly translate: (key: string) => string;
}) {
  const rows = inventory ?? WULING_REBUILDING_DEPOT.recipe.inputs.map(({ itemId }) => ({
    itemId,
    count: simulationActive ? null : 0,
    capacity: WULING_REBUILDING_DEPOT.itemCapacity,
  }));
  const locale = appHost.state.settings.locale;

  return (
    <InspectorCollapsiblePanel
      dataInspectorKey={INSPECTOR_TYPE.regionalRebuildingDepot}
      title={translate("inspector.regionalRebuildingDepot.title")}
    >
      <dl className={cm(styles, "kv rebuilding-depot-inventory")}>
        <dt>{translate("inspector.regionalRebuildingDepot.submissionInterval")}</dt>
        <dd>{WULING_REBUILDING_DEPOT.periodSeconds.toLocaleString(locale)} {translate("productionPlanning.second_short")}</dd>
      </dl>
      <dl className={cm(styles, "kv-grid rebuilding-depot-inventory")}>
        {rows.map(({ itemId, count, capacity }) => {
          const item = appHost.workspace.registry.queries.findItemDefinition(itemId);
          return (
            <div className={cm(styles, "kv")} data-item-id={itemId} key={itemId}>
              <dt>{item === null ? itemId : translate(item.nameKey)}</dt>
              <dd>{count === null ? "—" : count.toLocaleString(locale)} / {capacity.toLocaleString(locale)}</dd>
            </div>
          );
        })}
      </dl>
    </InspectorCollapsiblePanel>
  );
}
