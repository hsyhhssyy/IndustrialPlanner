import type {
  SimulationDeviceRuntimeChannelRecipeStatus,
  SimulationDocumentRuntimeReadModel,
  SimulationState,
} from "@/domain/simulation/types/simulation-types";

export interface SimulationRecipeProgressPresentationInput {
  readonly channelStatus: SimulationDeviceRuntimeChannelRecipeStatus | null;
  readonly documentStatus: SimulationDocumentRuntimeReadModel | null;
  readonly simulationState: SimulationRecipePresentationState | null;
  readonly elapsedWallSeconds: number;
}

export interface SimulationRecipePresentationState {
  readonly runningState: SimulationState["runningState"];
  readonly simulationSpeed: SimulationState["simulationSpeed"];
  readonly timeline: Pick<SimulationState["timeline"], "isSeeking">;
}

/** 将未来仿真时距换算为预计播放等待时间，独立于前端素材的帧时长。 */
export function resolvePlaybackWaitSeconds(
  simulationState: SimulationRecipePresentationState | null,
  simulationSeconds: number,
): number {
  return simulationState?.runningState === "start" && !simulationState.timeline?.isSeeking
    && simulationState.simulationSpeed > 0
    ? simulationSeconds / simulationState.simulationSpeed : Infinity;
}

export function resolvePresentedRecipeProgressSeconds(
  input: SimulationRecipeProgressPresentationInput,
): number | null {
  const { channelStatus, documentStatus, simulationState } = input;
  if (
    channelStatus === null
    || channelStatus.progressSeconds === null
    || channelStatus.desiredSeconds === null
  ) {
    return null;
  }

  const authorityProgress = Math.min(
    Math.max(0, channelStatus.progressSeconds),
    Math.max(0, channelStatus.desiredSeconds),
  );
  if (
    !channelStatus.isProgressing
    || documentStatus === null
    || simulationState === null
    || simulationState.runningState !== "start"
    || simulationState.timeline.isSeeking
    || !Number.isFinite(documentStatus.tickRate)
    || documentStatus.tickRate <= 0
  ) {
    return authorityProgress;
  }

  const phase = Math.min(
    1,
    Math.max(
      0,
      input.elapsedWallSeconds
        * simulationState.simulationSpeed
        * documentStatus.tickRate,
    ),
  );
  return Math.min(
    authorityProgress + phase / documentStatus.tickRate,
    channelStatus.desiredSeconds,
  );
}

// AI-REMOVED 2026-11-28:
// Reason: 阵列从实际公开快照校准播放速度后，名义倍速插值只由配方进度使用。
// Trigger: 保持阵列和配方进度原有职责，收回当轮提取的公共函数。
// Evidence: resolvePresentedTickElapsedSeconds 仅剩同文件唯一调用。
// Replacement: resolvePresentedRecipeProgressSeconds 内原有的单 tick 插值。
// Risk: Low
// Human Review: Required
// Original code:
// /** 根据最后公开的真实 tick 在其展示区间内插值。暂停或跳转时维持已提交时刻。 */
// export function resolvePresentedTickElapsedSeconds(
//   input: Omit<SimulationRecipeProgressPresentationInput, "channelStatus">,
// ): number {
//   const { documentStatus, simulationState } = input;
//   if (
//     documentStatus === null
//     || simulationState === null
//     || simulationState.runningState !== "start"
//     || simulationState.timeline?.isSeeking
//     || !Number.isFinite(documentStatus.tickRate)
//     || documentStatus.tickRate <= 0
//   ) {
//     return 0;
//   }
//   const phase = Math.min(
//     1,
//     Math.max(
//       0,
//       input.elapsedWallSeconds
//         * simulationState.simulationSpeed
//         * documentStatus.tickRate,
//     ),
//   );
//   return phase / documentStatus.tickRate;
// }
