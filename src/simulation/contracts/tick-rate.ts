export const STANDARD_TICK_RATE_PER_SECOND = 20
export const FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND = 4
export const FACTORIO_DENSE_LOW_STANDARD_TICK_RATE_PER_SECOND = 2
export const RECIPE_PHASE_DURATION_SECONDS = 0.5
export const DEFAULT_SIMULATION_SPEED = 1

/** tick 1 是业务时间原点；完整整秒结算之后才能原地改变 Dense 时间单位。 */
export function isSimulationWholeSecondTick(tickNumber: number, standardTickRate: number): boolean {
	return Number.isSafeInteger(tickNumber) && tickNumber >= 0
		&& Number.isSafeInteger(standardTickRate) && standardTickRate > 0
		&& (tickNumber === 0 || (tickNumber - 1) % standardTickRate === 0)
}

// 除 add time 使用 simulationSpeed 外，所有 tick <-> second 换算都必须走 standard tick rate。
export function convertSimulationTicksToSeconds(
	tickCount: number,
	standardTickRate = STANDARD_TICK_RATE_PER_SECOND,
): number {
	return tickCount / standardTickRate
}

export function convertSimulationSecondsToTicksExact(
	durationSeconds: number,
	standardTickRate: number,
): number | null {
	if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
		return null
	}
	const durationTicks = durationSeconds * standardTickRate
	return Number.isSafeInteger(durationTicks) && durationTicks > 0
		? durationTicks
		: null
}

/**
 * 在以 tick 1 为共同业务相位原点的两套标准频率之间换算 tick 坐标。
 * 历史时间戳允许落在目标频率的两个真实 tick 之间，因此返回值可以是小数。
 */
export function convertSimulationPhaseTickBetweenRates(
	tickNumber: number,
	previousStandardTickRate: number,
	nextStandardTickRate: number,
): number {
	if (tickNumber === 0) {
		return 0
	}
	return 1 + (tickNumber - 1) * nextStandardTickRate / previousStandardTickRate
}

/** 当前真实 tick 只有能被目标频率精确表达时才允许作为热切换锚点。 */
export function convertSimulationPhaseTickBetweenRatesExact(
	tickNumber: number,
	previousStandardTickRate: number,
	nextStandardTickRate: number,
): number | null {
	if (
		!Number.isSafeInteger(tickNumber)
		|| tickNumber < 0
		|| !Number.isSafeInteger(previousStandardTickRate)
		|| previousStandardTickRate <= 0
		|| !Number.isSafeInteger(nextStandardTickRate)
		|| nextStandardTickRate <= 0
	) {
		return null
	}
	const converted = convertSimulationPhaseTickBetweenRates(
		tickNumber,
		previousStandardTickRate,
		nextStandardTickRate,
	)
	return Number.isSafeInteger(converted) && converted >= 0 ? converted : null
}

export function resolveRecipePhaseTicks(standardTickRate: number): number | null {
	return convertSimulationSecondsToTicksExact(
		RECIPE_PHASE_DURATION_SECONDS,
		standardTickRate,
	)
}
