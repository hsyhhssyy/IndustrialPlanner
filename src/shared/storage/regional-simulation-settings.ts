// AI-REMOVED 2026-12-05:
// Reason: 区域多基地仿真提升为正式能力。
// Trigger: 用户要求在支持的地图恒开启并取消选项。
// AI-CORRECTION 2026-12-06: 恒定解锁基地面板开关；实际仿真模式继续由该开关选择。
// Evidence: 工作台不再读取或写入旧的实验设置。
// Replacement: None
// Risk: Low
// Human Review: Required
// Original code:
// const REGIONAL_MULTI_BASE_EXPERIMENTAL_KEY = "v3-experimental-regional-multi-base";
//
// export function readRegionalMultiBaseExperimentalEnabled(): boolean {
//   try {
//     return globalThis.localStorage?.getItem(REGIONAL_MULTI_BASE_EXPERIMENTAL_KEY) === "true";
//   } catch {
//     return false;
//   }
// }
//
// export function writeRegionalMultiBaseExperimentalEnabled(enabled: boolean): void {
//   try {
//     if (enabled) {
//       globalThis.localStorage?.setItem(REGIONAL_MULTI_BASE_EXPERIMENTAL_KEY, "true");
//     } else {
//       globalThis.localStorage?.removeItem(REGIONAL_MULTI_BASE_EXPERIMENTAL_KEY);
//     }
//   } catch {
//     // 隐私模式或存储不可用时保持会话内存值。
//   }
// }
