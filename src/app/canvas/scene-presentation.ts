import { action, comparer, observable, reaction } from "mobx";
import type { ScenePresentation, ScenePresentationSettings } from "@/domain/document/scene-view-input";
import type { AppHost } from "@/app/host/app-host";
import { createSnapshotStore } from "@/shared/snapshot/snapshot-store";

const PRESENTATION_KEYS = [
  "locale", "themeId", "gameUseBlueprintStyleDeviceImages", "gamePlayDeviceAnimations",
  "gameShowDeviceNames", "gameShowDeviceIcons", "gameShowDeviceStatusIcons",
  "gameAlwaysShowGridLines", "gameAlwaysShowPowerRange",
  "gamePipeWallReflection", "gameShowPipeExactFluidPosition", "showGrassBackground", "showRegionAnnotations",
  "debugDisableCargoEntryAnimation", "debugMode", "regionalMultiBaseEnabled",
] as const satisfies readonly (keyof ScenePresentationSettings)[];

/** 显示偏好只读投影；局部覆盖不回写用户设置。 */
export function createScenePresentation(options: {
  readonly app: AppHost;
  readonly readTools: () => Pick<ScenePresentation, "activeTool" | "moveKind" | "toolInfo">;
  readonly showBaseBoundary: boolean;
  readonly useWorkbenchDiagonalGuide?: boolean;
  readonly settings?: Partial<ScenePresentationSettings>;
  readonly regionAnnotations?: ScenePresentation["regionAnnotations"];
}) {
  const regionAnnotations = observable.box(options.regionAnnotations, { deep: false });
  const read = (): ScenePresentation => {
    const { activeTool, moveKind, toolInfo } = options.readTools();
    return {
      settings: { ...Object.fromEntries(PRESENTATION_KEYS.map((key) => [key, options.app.state.settings[key]])),
        ...options.settings,
        gameShowDiagonalGuide: options.useWorkbenchDiagonalGuide === true
          && options.app.state.settings.gameShowDiagonalGuide,
      } as ScenePresentationSettings,
      theme: options.app.state.theme,
      screenProfile: { ...options.app.state.screenProfile },
      activeTool,
      moveKind,
      toolInfo: { marqueeType: toolInfo.marqueeType, darkPipeLink: toolInfo.darkPipeLink },
      showBaseBoundary: options.showBaseBoundary,
      regionAnnotations: regionAnnotations.get(),
      attachmentFocus: options.app.internalState.runtime.attachmentFocus,
    };
  };
  const snapshot = createSnapshotStore(read());
  const dispose = reaction(read, (next) => snapshot.setSnapshot(next), { equals: comparer.structural });
  return { snapshot: { getSnapshot: snapshot.getSnapshot, subscribe: snapshot.subscribe },
    setRegionAnnotations: action((next: ScenePresentation["regionAnnotations"]) => regionAnnotations.set(next)), dispose };
}
