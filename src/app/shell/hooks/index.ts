import type { AppHost } from "@/app/host/app-host";
import { isDraftBaseId, isRegionalBaseId } from "@/shared/simulation-engine";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";
import { useEditorDocumentSnapshot } from "./use-editor-document";

export { useEditorDocumentSnapshot } from "./use-editor-document";
export { useBaseSwitch, type BaseSwitch } from "./use-base-switch";

export function useMultiBaseSetting(appHost: AppHost): boolean {
  const baseId = useEditorDocumentSnapshot(appHost.workspace.editor, selectDocumentBaseId);
  return baseId !== null && !isDraftBaseId(baseId) && appHost.state.settings.regionalMultiBaseEnabled;
}

export function useRegionalWorkbench(appHost: AppHost): boolean {
  const baseId = useEditorDocumentSnapshot(appHost.workspace.editor, selectDocumentBaseId);
  return baseId !== null && isRegionalBaseId(baseId);
}
