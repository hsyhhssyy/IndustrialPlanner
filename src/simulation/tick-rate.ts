// AI-REMOVED 2026-09-09:
// Reason: 按仿真引擎与状态所有权重组，原实现迁入明确的职责模块。
// Trigger: 用户授权抽离 dense / legacy 公共接口并重组 legacy。
// Evidence: 原入口混合引擎选择、查询、Worker bridge 与 legacy 控制状态。
// Replacement: src/simulation/contracts/tick-rate.ts
// Risk: 异步生命周期与查询语义由双引擎回归验证。
// Human Review: Required
//
// Original code:
// export const STANDARD_TICK_RATE_PER_SECOND = 20
// export const FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND = 2
// export const RECIPE_PHASE_DURATION_SECONDS = 0.5
// export const DEFAULT_SIMULATION_SPEED = 1
//
// // 除 add time 使用 simulationSpeed 外，所有 tick <-> second 换算都必须走 standard tick rate。
// export function convertSimulationTicksToSeconds(
// 	tickCount: number,
// 	standardTickRate = STANDARD_TICK_RATE_PER_SECOND,
// ): number {
// 	return tickCount / standardTickRate
// }
//
// export function convertSimulationSecondsToTicksExact(
// 	durationSeconds: number,
// 	standardTickRate: number,
// ): number | null {
// 	if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
// 		return null
// 	}
// 	const durationTicks = durationSeconds * standardTickRate
// 	return Number.isSafeInteger(durationTicks) && durationTicks > 0
// 		? durationTicks
// 		: null
// }
//
// export function resolveRecipePhaseTicks(standardTickRate: number): number | null {
// 	return convertSimulationSecondsToTicksExact(
// 		RECIPE_PHASE_DURATION_SECONDS,
// 		standardTickRate,
// 	)
// }
//
