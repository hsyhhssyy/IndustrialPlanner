import type { RuntimeTickSnapshot } from "../contracts";
import type { SimulationRuntimeExport } from "./runtime-export";

export interface TimelineWorkerStatus {
  readonly enabled: boolean;
  readonly startTimelineTickNumber: number | null;
  readonly availableFromTimelineTickNumber: number | null;
  readonly availableToTimelineTickNumber: number | null;
  readonly capacityTimelineTicks: number;
  readonly stepStandardTicks: number;
  /** 时间轴专用仿真进程实际锁定的动态帧率，用于确认粗步长预测没有退化为逐 tick。 */
  readonly dynamicTickRate: number | null;
}

export type TimelineWorkerRequest =
  | {
      readonly type: "load-timeline";
      readonly requestId: number;
      readonly runtimeExport: SimulationRuntimeExport;
      readonly startTimelineTickNumber: number;
      /** 库存等运行时操作可能落在时间轴采样点之间，从实际改动刻推进到此采样点。 */
      readonly startStandardTickNumber?: number;
      readonly retainedFromTimelineTickNumber?: number;
      readonly targetTimelineTickNumber?: number;
      readonly capacityTimelineTicks: number;
      readonly stepStandardTicks: number;
    }
  | {
      readonly type: "retarget-timeline";
      readonly requestId: number;
      readonly retainedFromTimelineTickNumber: number;
      readonly targetTimelineTickNumber: number;
    }
  | {
      readonly type: "get-timeline-status";
      readonly requestId: number;
    }
  | {
      readonly type: "get-timeline-checkpoint";
      readonly requestId: number;
      readonly timelineTickNumber: number;
    }
  | {
      readonly type: "get-timeline-presentation-frame";
      readonly requestId: number;
      readonly timelineTickNumber: number;
    }
  | {
      /** 批量读取已计算的呈现帧；只返回当前缓存中存在的帧，不等待未来预测。 */
      readonly type: "get-timeline-presentation-frame-range";
      readonly requestId: number;
      readonly fromTimelineTickNumber: number;
      readonly toTimelineTickNumber: number;
    }
  | {
      readonly type: "stop-timeline";
      readonly requestId: number;
    };

export type TimelineWorkerResponse =
  | {
      readonly type: "timeline-loaded";
      readonly requestId: number;
      readonly status: TimelineWorkerStatus;
    }
  | {
      readonly type: "timeline-retargeted";
      readonly requestId: number;
      readonly status: TimelineWorkerStatus;
    }
  | {
      readonly type: "timeline-status";
      readonly requestId: number;
      readonly status: TimelineWorkerStatus;
    }
  | {
      readonly type: "timeline-checkpoint-result";
      readonly requestId: number;
      readonly timelineTickNumber: number;
      readonly runtimeExport: SimulationRuntimeExport | null;
      readonly status: TimelineWorkerStatus;
    }
  | {
      readonly type: "timeline-presentation-frame-result";
      readonly requestId: number;
      readonly timelineTickNumber: number;
      readonly snapshot: RuntimeTickSnapshot | null;
      readonly status: TimelineWorkerStatus;
    }
  | {
      readonly type: "timeline-presentation-frame-range-result";
      readonly requestId: number;
      readonly fromTimelineTickNumber: number;
      readonly toTimelineTickNumber: number;
      readonly frames: readonly TimelinePresentationFrame[];
      readonly status: TimelineWorkerStatus;
    }
  | {
      readonly type: "timeline-stopped";
      readonly requestId: number;
      readonly status: TimelineWorkerStatus;
    };

export interface TimelinePresentationFrame {
  readonly timelineTickNumber: number;
  readonly snapshot: RuntimeTickSnapshot;
}
