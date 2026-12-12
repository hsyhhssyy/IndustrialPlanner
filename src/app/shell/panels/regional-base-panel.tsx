import { observer } from "mobx-react-lite";

import type { AppHost } from "@/app/host/app-host";
import styles from "@/app/shell/app-shell.module.scss";
import { useEditorDocumentSnapshot } from "@/app/shell/hooks";
import { cm } from "@/app/shell/shared/css-module-class";
import { WorkbenchIcon } from "@/app/shell/shared/workbench-icons";
import { REGIONAL_DRAFT_ID, REGIONAL_REGION } from "@/shared/simulation-engine";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";

export const RegionalBasePanel = observer(function RegionalBasePanel({ appHost }: { appHost: AppHost }) {
  const t = appHost.actions.translate;
  const baseId = useEditorDocumentSnapshot(appHost.workspace.editor, selectDocumentBaseId);
  const draft = baseId === REGIONAL_DRAFT_ID;
  const readings = appHost.workspace.simulation?.state.regional;
  return (
    <div className={cm(styles, "stack")}>
      <article className={cm(styles, "inspector-card")}>
        <div className={cm(styles, "card-header")}>
          <h3>{t("rightDock.base")}</h3>
          {draft && <span className={cm(styles, "regional-resources-region")}>{REGIONAL_REGION}</span>}
        </div>
        <button
          className={cm(styles, "base-current-button")}
          data-ui-button-id="base-current-select"
          onClick={() => appHost.internalActions.openDialog("base-select")}
          type="button"
        >
          <span className={cm(styles, "base-current-button-label")}>
            {draft ? t("baseProblems.baseName.draft_box") : REGIONAL_REGION}
          </span>
          <span className={cm(styles, "base-current-button-icon")}><WorkbenchIcon kind="edit" /></span>
        </button>
      </article>
      {draft && (
        <article className={cm(styles, "inspector-card")}>
          <div className={cm(styles, "card-header")}>
            <h3>{t("workbench.panel.simulation.title")}</h3>
          </div>
          <div className={cm(styles, "device-stats-row")}>
            <span>{t("workbench.regional.loadedBuildings")}</span>
            <span data-regional-reading="building-count">{readings?.buildingCount ?? "—"}</span>
          </div>
          <div className={cm(styles, "device-stats-row")}>
            <span>{t("workbench.regional.tick")}</span>
            <span data-regional-reading="tick">{readings?.tickNumber ?? "—"}</span>
          </div>
        </article>
      )}
    </div>
  );
});
