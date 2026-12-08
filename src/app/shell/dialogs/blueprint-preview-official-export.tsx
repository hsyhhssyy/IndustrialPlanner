import { useMemo } from "react";
import LucideChevronLeft from "~icons/lucide/chevron-left";

import type { WorldEntity } from "@/domain/document/world-document";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import type { BlueprintLibraryRecord } from "@/shared/blueprints/blueprint-library";
import type {
  GameBlueprintCompatibilityIssue,
  GameBlueprintExportResult,
} from "@/shared/game-blueprint-export";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared";

export interface BlueprintPreviewOfficialExportProps {
  readonly sourceRecord: BlueprintLibraryRecord;
  readonly result: GameBlueprintExportResult;
  readonly entityDefinitions: readonly EntityDefinition[];
  readonly activeErrorMessage: string | null;
  readonly isCopyingIssues: boolean;
  readonly issuesCopied: boolean;
  readonly translate: (key: string) => string;
  readonly onBack: () => void;
  readonly onSaveOfficialJson: () => void;
  readonly onCopyIssues: () => void;
  readonly onSaveIssues: () => void;
}

type ExportStatusKind = "clean" | "warning" | "blocked";

/**
 * 蓝图预览对话框内的「官方蓝图 JSON 导出」视图，展示基于当前选中蓝图的转换结果与全部兼容性问题。
 */
export function BlueprintPreviewOfficialExport({
  sourceRecord,
  result,
  entityDefinitions,
  activeErrorMessage,
  isCopyingIssues,
  issuesCopied,
  translate: t,
  onBack,
  onSaveOfficialJson,
  onCopyIssues,
  onSaveIssues,
}: BlueprintPreviewOfficialExportProps) {
  const definitionById = useMemo(
    () => new Map(entityDefinitions.map((definition) => [definition.id, definition])),
    [entityDefinitions],
  );

  let errorCount = 0;
  let warningCount = 0;
  for (const issue of result.issues) {
    if (issue.severity === "error") {
      errorCount += 1;
    } else {
      warningCount += 1;
    }
  }

  const canSaveOfficialJson = result.blueprint !== null;
  const statusKind: ExportStatusKind = !canSaveOfficialJson
    ? "blocked"
    : result.issues.length > 0
      ? "warning"
      : "clean";
  const statusLabel = statusKind === "blocked"
    ? t("workbench.blueprint.officialExportBlocked")
    : statusKind === "warning"
      ? t("workbench.blueprint.officialExportWithWarnings")
      : t("workbench.blueprint.officialExportClean");
  const statusClassName = statusKind === "blocked"
    ? "blueprint-preview-official-export-status is-blocked"
    : statusKind === "warning"
      ? "blueprint-preview-official-export-status is-warning"
      : "blueprint-preview-official-export-status is-clean";

  return (
    <section
      aria-label={t("workbench.blueprint.officialExportTitle")}
      className={cm(styles, "blueprint-preview-official-export-card")}
      data-blueprint-official-export-panel
      data-exportable={canSaveOfficialJson ? "true" : "false"}
    >
      <div className={cm(styles, "blueprint-preview-official-export-toolbar")}>
        <button
          aria-label={t("workbench.blueprint.officialExportBack")}
          className={cm(styles, "blueprint-utility-button blueprint-preview-folder-picker-back-button")}
          data-ui-button-id="blueprint-preview-official-export-back-button"
          onClick={onBack}
          title={t("workbench.blueprint.officialExportBack")}
          type="button"
        >
          <LucideChevronLeft className={cm(styles, "button-icon-image")} />
        </button>
        <div className={cm(styles, "blueprint-preview-official-export-title-group")}>
          <h4>{t("workbench.blueprint.officialExportTitle")}</h4>
          <span className={cm(styles, "blueprint-preview-official-export-blueprint-name")}>
            {sourceRecord.name}
          </span>
        </div>
      </div>

      {activeErrorMessage === null ? null : (
        <p className={cm(styles, "save-blueprint-error")} role="alert">
          {activeErrorMessage}
        </p>
      )}

      <div
        className={cm(styles, statusClassName)}
        data-official-export-status={statusKind}
      >
        <span className={cm(styles, "blueprint-preview-official-export-status-text")}>
          {statusLabel}
        </span>
        {errorCount > 0 || warningCount > 0 ? (
          <div className={cm(styles, "blueprint-preview-official-export-counts")}>
            {errorCount > 0 ? (
              <span className={cm(styles, "blueprint-preview-official-export-count-pill is-error")}>
                {t("workbench.blueprint.officialExportIssueCountError")} {errorCount}
              </span>
            ) : null}
            {warningCount > 0 ? (
              <span className={cm(styles, "blueprint-preview-official-export-count-pill is-warning")}>
                {t("workbench.blueprint.officialExportIssueCountWarning")} {warningCount}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {result.issues.length === 0 ? (
        <div
          className={cm(styles, "blueprint-preview-official-export-empty")}
          data-official-export-empty-issues
        >
          {t("workbench.blueprint.officialExportClean")}
        </div>
      ) : (
        <ul
          className={cm(styles, "blueprint-preview-official-export-issue-list")}
          data-official-export-issue-list
        >
          {result.issues.map((issue, index) => (
            <OfficialExportIssueItem
              definitionById={definitionById}
              entities={sourceRecord.entities}
              issue={issue}
              key={`${issue.code}:${issue.entityId ?? ""}:${issue.path ?? ""}:${issue.linkId ?? ""}:${index}`}
              translate={t}
            />
          ))}
        </ul>
      )}

      <div className={cm(styles, "blueprint-preview-official-export-actions")}>
        <button
          className={cm(styles, "save-blueprint-primary-button")}
          data-ui-button-id="blueprint-preview-official-export-save-button"
          disabled={!canSaveOfficialJson}
          onClick={onSaveOfficialJson}
          type="button"
        >
          {t("workbench.blueprint.officialExportSaveJson")}
        </button>
        <div className={cm(styles, "blueprint-preview-official-export-secondary-actions")}>
          <button
            className={cm(styles, "save-blueprint-secondary-button")}
            data-ui-button-id="blueprint-preview-official-export-copy-issues-button"
            disabled={isCopyingIssues}
            onClick={onCopyIssues}
            type="button"
          >
            {issuesCopied
              ? t("workbench.blueprint.officialExportCopyIssuesCopied")
              : t("workbench.blueprint.officialExportCopyIssues")}
          </button>
          <button
            className={cm(styles, "save-blueprint-secondary-button")}
            data-ui-button-id="blueprint-preview-official-export-save-issues-button"
            onClick={onSaveIssues}
            type="button"
          >
            {t("workbench.blueprint.officialExportSaveIssues")}
          </button>
        </div>
      </div>
    </section>
  );
}

function OfficialExportIssueItem({
  issue,
  entities,
  definitionById,
  translate: t,
}: {
  readonly issue: GameBlueprintCompatibilityIssue;
  readonly entities: Readonly<Record<string, WorldEntity>>;
  readonly definitionById: ReadonlyMap<string, EntityDefinition>;
  readonly translate: (key: string) => string;
}) {
  const isError = issue.severity === "error";
  const severityLabel = isError
    ? t("workbench.blueprint.officialExportSeverityError")
    : t("workbench.blueprint.officialExportSeverityWarning");

  const entity = issue.entityId !== undefined ? entities[issue.entityId] : undefined;
  const entityDisplay = resolveEntityDisplayLabel(issue.entityId, entity, definitionById, t);

  return (
    <li
      className={cm(
        styles,
        isError
          ? "blueprint-preview-official-export-issue is-error"
          : "blueprint-preview-official-export-issue is-warning",
      )}
      data-issue-code={issue.code}
      data-issue-severity={issue.severity}
      data-official-export-issue-row
    >
      <div className={cm(styles, "blueprint-preview-official-export-issue-head")}>
        <span
          className={cm(
            styles,
            isError
              ? "blueprint-preview-official-export-severity is-error"
              : "blueprint-preview-official-export-severity is-warning",
          )}
        >
          {severityLabel}
        </span>
        <span className={cm(styles, "blueprint-preview-official-export-issue-code")}>
          {issue.code}
        </span>
      </div>
      <p className={cm(styles, "blueprint-preview-official-export-issue-message")}>
        {issue.message}
      </p>
      {(entityDisplay !== null || issue.position !== undefined || issue.path !== undefined || issue.linkId !== undefined) ? (
        <div className={cm(styles, "blueprint-preview-official-export-issue-meta")}>
          {entityDisplay !== null ? (
            <span>{`${t("workbench.blueprint.officialExportFieldEntity")}: ${entityDisplay}`}</span>
          ) : null}
          {issue.position !== undefined ? (
            <span>{`${t("workbench.blueprint.officialExportFieldPosition")}: (${issue.position.x}, ${issue.position.y})`}</span>
          ) : null}
          {issue.path !== undefined ? (
            <span>{`${t("workbench.blueprint.officialExportFieldPath")}: ${issue.path}`}</span>
          ) : null}
          {issue.linkId !== undefined ? (
            <span>{`${t("workbench.blueprint.officialExportFieldLink")}: ${issue.linkId}`}</span>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function resolveEntityDisplayLabel(
  entityId: string | undefined,
  entity: WorldEntity | undefined,
  definitionById: ReadonlyMap<string, EntityDefinition>,
  translate: (key: string) => string,
): string | null {
  if (entityId === undefined) {
    return null;
  }
  if (entity === undefined) {
    return entityId;
  }
  const definition = definitionById.get(entity.definitionId);
  if (definition === undefined) {
    return entityId;
  }
  const translated = translate(definition.nameKey);
  const name = translated === definition.nameKey ? definition.id : translated;
  return `${name} (${entityId})`;
}
