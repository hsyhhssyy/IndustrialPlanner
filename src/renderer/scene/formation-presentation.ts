import { Reaction, reaction } from "mobx"
import type { ScenePresentation, SceneViewInput } from "@/domain/document/scene-view-input"
import { EntityCollectionType } from "@/domain/editor/types/editor-types"
import type { SimulationDeviceRuntimeStatusReadModel, SimulationDocumentRuntimeReadModel } from "@/domain/simulation/types/simulation-types"
import { CONSUMPTION_RECIPE_CHANNEL_TYPE } from "@/shared/consumption-channel"
import { resolvePlaybackWaitSeconds } from "@/shared/simulation-recipe-progress"
import { getRotatedGridFootprint } from "@/shared/geometry/grid"
import {
  collectPeriodicRangeRegions, isPeriodicRangeConflictReason,
  PERIODIC_RANGE_TIME_UNITS_PER_SECOND, resolvePeriodicRangeLayerState, resolvePeriodicRangeLayoutSourceCounts,
  type PeriodicRangeRegion, type PeriodicRangeRegionSource,
} from "@/shared/periodic-range-conversion"
import type { FormationSpriteInstance, FormationSpriteVisual } from "../ranges"

type Direction = FormationSpriteInstance["incomingDirections"][number]
interface RegionContributor {
  source: PeriodicRangeRegionSource
  direction: Direction
  consumptionChannelIds: readonly string[]
  requiresPower: boolean
}

interface RegionLayout {
  region: PeriodicRangeRegion
  contributors: readonly RegionContributor[]
  aggregate: ReturnType<typeof resolvePeriodicRangeLayerState>
  layoutTiers: Readonly<Record<Exclude<FormationSpriteVisual, "white">, number>>
}

interface RegionPlayback {
  readonly visual: FormationSpriteVisual
  readonly period: number
  readonly readyAtSeconds: number
  centerSeconds: number | null
}

interface PlaybackObservation {
  readonly worldSeconds: number
  readonly elapsedSeconds: number
}

function resolveObservedWallTimeScale(observations: readonly PlaybackObservation[], nominal: number,
  realTickSeconds: number): number {
  const [first, second, third, latest] = observations
  if (!first || !second || !third || !latest) return nominal
  // 只用持续慢下来的公开进度校准；单次迟到或追赶不能改变下一段的预测。
  const slowerThanNominal = (from: PlaybackObservation, to: PlaybackObservation) =>
    (to.elapsedSeconds - from.elapsedSeconds) / nominal - (to.worldSeconds - from.worldSeconds) > realTickSeconds / 4
  if (!slowerThanNominal(first, second) || !slowerThanNominal(second, third) || !slowerThanNominal(third, latest)) return nominal
  const wallTimeScale = (from: PlaybackObservation, to: PlaybackObservation) =>
    (to.elapsedSeconds - from.elapsedSeconds) / (to.worldSeconds - from.worldSeconds)
  const scales = [wallTimeScale(first, second), wallTimeScale(second, third), wallTimeScale(third, latest)]
  return scales.sort((left, right) => left - right)[1] ?? nominal
}

// AI-REMOVED 2026-11-28:
// Reason: 以前按仿真秒逐帧计算闪烁，相同的素材会跟随倍速变快或变慢。
// Trigger: 仿真倍率与阵列动画帧率解耦。
// Evidence: 旧实现将 progress 加上按仿真速度插值的 delta 后直接传给素材相位。
// Replacement: 下方 RegionPlayback 锁定表现时钟上的片段中点，快照仅用于预测后续结算。
// Risk: 开播后的突发变速或 Worker 停滞可能让实际结算暂时偏离已锁定的闪烁中点。
// Human Review: Required
// Original code:
// private readonly lastActiveSample = new Map<string, { seconds: number, boundary: number, period: number, visual: FormationSpriteInstance["visual"] }>()
// private lastBoundary = new Map<string, { time: number, visual: FormationSpriteInstance["visual"] }>()
// const boundary = Math.round((seconds - progress) * PERIODIC_RANGE_TIME_UNITS_PER_SECOND)
// const previous = this.lastBoundary.get(region.regionId)
// // t=0 没有结算；只在看到真实边界快照后播放后半段，跳过的历史边界不补播。
// // AI-CORRECTION 2026-11-28：连续正向播放可以跨过一个未逐帧公开的边界，以两侧有效阵型确认。
// const active = this.lastActiveSample.get(region.regionId)
// const crossed = playing && active !== undefined && active.period === period && active.visual === visual
//   && active.seconds < seconds && boundary - active.boundary === Math.round(period * PERIODIC_RANGE_TIME_UNITS_PER_SECOND)
// if (playing && tier > 0 && period > 0) {
//   this.lastActiveSample.set(region.regionId, { seconds, boundary, period, visual })
// } else {
//   this.lastActiveSample.delete(region.regionId)
// }
// if ((progress === 0 || crossed) && period > 0 && seconds > 0 && tier > 0 && !seeking) {
//   this.lastBoundary.set(region.regionId, { time: boundary, visual })
// } else if (previous?.time !== boundary || previous?.visual !== visual || tier === 0) {
//   this.lastBoundary.delete(region.regionId)
// }
// // 插值至下一 tick 的开区间；Worker 停滞时不让渲染提前到达结算中点。
// const phase = Math.min(progress + delta, Math.max(0, period - 1 / PERIODIC_RANGE_TIME_UNITS_PER_SECOND))
// const settlementOffsetSeconds = period > 0 && instance.tier > 0
//   ? (settled && phase < period / 2 ? phase : phase - period) : null
// return { ...instance, elapsedSeconds: running ? seconds + delta : nowMs / 1000, settlementOffsetSeconds, secondsSinceSettlement: settled ? phase : null }

export function showsFormationDraft({ activeTool, moveKind }: ScenePresentation): boolean {
  return activeTool === "single-placement" || activeTool === "blueprint-placement"
    || (activeTool === "move" && moveKind === "ordinary")
}

function collectLayouts(source: SceneViewInput["source"], previewIds: readonly string[], ghostIds: readonly string[]): RegionLayout[] {
  let document = source.snapshot.getSnapshot().document
  if (previewIds.length > 0) {
    const entities = { ...document.entities }
    for (const id of ghostIds) delete entities[id]
    for (const id of previewIds) {
      const draft = source.queries.getEntityById(id)
      if (draft) entities[id] = draft
    }
    document = { ...document, entities, entityOrder: [...document.entityOrder, ...previewIds] }
  }
  return collectPeriodicRangeRegions({
    document, registry: source.registry, activeActivityIds: [],
    isSourceInvalid: id => source.queries.getEntityPlacementValidation(id).reasons
      .some(reason => isPeriodicRangeConflictReason(reason.code)),
  }).map(region => {
    const contributors: RegionContributor[] = []
    for (const contributor of region.sources) {
      if (contributor.invalid) continue
      const entity = document.entities[contributor.entityId]
      const def = entity && source.registry.queries.findEntityDefinition(entity.definitionId)
      if (!entity || !def) continue
      const footprint = getRotatedGridFootprint(def.footprint, entity.rotation)
      const rect = region.gridRect
      const dx = 2 * (entity.position.x - rect.x) + footprint.width - rect.width
      const dy = 2 * (entity.position.y - rect.y) + footprint.height - rect.height
      const direction = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up")
      contributors.push({ source: contributor, direction, requiresPower: def.requiresPower,
        consumptionChannelIds: def.recipeChannels.filter(channel => channel.type === CONSUMPTION_RECIPE_CHANNEL_TYPE)
          .map(channel => channel.id) })
    }
    const { ming, hui } = resolvePeriodicRangeLayoutSourceCounts(region)
    const aggregate = resolvePeriodicRangeLayerState(ming, hui)
    const layoutTiers = { ming, hui, heng: aggregate.effect === "heng" ? aggregate.layers : 0 }
    return { region, contributors, aggregate, layoutTiers }
  })
}

export class FormationPresentation {
  private layouts: RegionLayout[] = []
  private documentKey: string | null = null
  private documentVersion = -1
  private layoutDraftKey = ""
  private sampleKey = ""
  private sampleTimeMs = 0
  private samples: { instance: FormationSpriteInstance, progress: number, period: number }[] = []
  private readonly playbackByRegion = new Map<string, RegionPlayback>()
  private readonly startedBoundariesByRegion = new Map<string, Set<number>>()
  private simulation: SceneViewInput["simulation"] = null
  private stopPlaybackReaction?: () => void
  private clockKey = ""
  private playbackRateKey = ""
  private readonly playbackObservations: PlaybackObservation[] = []
  private lastWorldTimeUnits: number | null = null
  private lastFrameMs: number | null = null
  private presentationTimeMs = 0
  private runtimeDirty = true
  private readonly runtimeReaction: Reaction
  public continuous = false

  public constructor(
    private readonly invalidate?: () => void,
    private readonly getTransitionHalfSeconds: (visual: FormationSpriteVisual) => number | null = () => null,
  ) {
    this.runtimeReaction = new Reaction("FormationPresentation.runtime", () => {
      this.runtimeDirty = true
      invalidate?.()
    })
  }

  public destroy(): void {
    this.runtimeReaction.dispose()
    this.stopPlaybackReaction?.()
  }

  private resetSettlements(): void {
    this.playbackByRegion.clear()
    this.startedBoundariesByRegion.clear()
    this.clockKey = ""
  }

  public sample(input: SceneViewInput, documentVersion: number, status: SimulationDocumentRuntimeReadModel | null,
    nowMs: number): readonly FormationSpriteInstance[] {
    const simulation = input.simulation
    const simulationChanged = simulation !== this.simulation
    const sourceSnapshot = input.source.snapshot.getSnapshot()
    const documentKey = sourceSnapshot.document.documentKey
    const mapChanged = documentKey !== this.documentKey
    if (simulationChanged) {
      this.simulation = simulation
      this.stopPlaybackReaction?.()
      this.stopPlaybackReaction = simulation === null ? undefined : reaction(
        () => [simulation.state.timeline?.isSeeking === true, simulation.state.runningState, resolvePlaybackWaitSeconds(simulation.state, 1)] as const,
        ([seeking, runningState]) => {
          this.playbackObservations.length = 0
          if (seeking || runningState === "stop") this.resetSettlements()
          this.invalidate?.()
        },
      )
    }
    const presentation = input.presentation.getSnapshot()
    const collections = showsFormationDraft(presentation) ? sourceSnapshot.interaction?.collections : undefined
    const previewIds = collections?.[EntityCollectionType.preview] ?? []
    const ghostIds = collections?.[EntityCollectionType.ghost] ?? []
    const layoutDraftKey = previewIds.length === 0 ? "" : JSON.stringify([previewIds, ghostIds])
    if (documentVersion !== this.documentVersion || simulationChanged || mapChanged || layoutDraftKey !== this.layoutDraftKey) {
      this.layouts = collectLayouts(input.source, previewIds, ghostIds)
      this.documentKey = documentKey
      this.documentVersion = documentVersion
      this.layoutDraftKey = layoutDraftKey
      this.sampleKey = ""
      // 同一地图编辑后保留原位阵面的播放；真正移走的阵面只回收显示记录。
      const regionIds = new Set(this.layouts.map(({ region }) => region.regionId))
      for (const regionId of this.playbackByRegion.keys()) {
        if (!regionIds.has(regionId)) this.playbackByRegion.delete(regionId)
      }
    }
    const state = simulation?.state
    const running = state?.runningState === "start" || state?.runningState === "pause"
    const preview = !state || state.runningState === "stop"
    const tick = status?.tickNumber ?? 0
    const worldTimeUnits = tick > 0 && status && status.standardTickRate > 0
      ? Math.round((tick - 1) * PERIODIC_RANGE_TIME_UNITS_PER_SECOND / status.standardTickRate) : null
    const seconds = (worldTimeUnits ?? 0) / PERIODIC_RANGE_TIME_UNITS_PER_SECOND
    const idleEnabled = presentation.settings.gamePlayDeviceAnimations
    const seeking = state?.timeline?.isSeeking === true
    const playing = state?.runningState === "start" && !seeking
    const advancing = playing || preview
    const backwards = this.lastFrameMs !== null && nowMs < this.lastFrameMs
    // 这一时钟只累计实际绘制时钟的增量；手动暂停与跳转冻结上次呈现相位。
    if (this.lastFrameMs === null || backwards) this.presentationTimeMs = nowMs
    else if (advancing && this.continuous) this.presentationTimeMs += nowMs - this.lastFrameMs
    const worldRewound = worldTimeUnits !== null && this.lastWorldTimeUnits !== null && worldTimeUnits < this.lastWorldTimeUnits
    if (!running || simulationChanged || mapChanged || seeking || worldRewound) {
      this.resetSettlements()
      this.playbackObservations.length = 0
      this.lastWorldTimeUnits = null
    } else if (backwards) {
      this.playbackByRegion.clear()
      this.playbackObservations.length = 0
      this.clockKey = ""
    }
    if (worldTimeUnits !== null && worldTimeUnits !== this.lastWorldTimeUnits) {
      // 已经过的边界不会再由连续播放预测，及时回收暂存的防重复记录。
      for (const [regionId, boundaries] of this.startedBoundariesByRegion) {
        for (const boundary of boundaries) {
          if (boundary <= worldTimeUnits) boundaries.delete(boundary)
        }
        if (boundaries.size === 0) this.startedBoundariesByRegion.delete(regionId)
      }
      this.lastWorldTimeUnits = worldTimeUnits
    }
    this.lastFrameMs = nowMs
    this.continuous = advancing
    const elapsedSeconds = this.presentationTimeMs / 1000
    const nominalWallTimeScale = resolvePlaybackWaitSeconds(state ?? null, 1)
    const tickRate = status?.tickRate ?? 0
    const realTickSeconds = Number.isFinite(tickRate) && tickRate > 0 ? 1 / tickRate : 0
    const playbackRateKey = [state?.runningState, seeking, tickRate, status?.standardTickRate, nominalWallTimeScale].join("|")
    if (this.playbackRateKey !== playbackRateKey) {
      this.playbackRateKey = playbackRateKey
      this.playbackObservations.length = 0
    }
    if (playing && tick > 0 && realTickSeconds > 0 && this.layouts.length > 0) {
      const previous = this.playbackObservations.at(-1)
      if (!previous || seconds > previous.worldSeconds) {
        if (previous?.elapsedSeconds === elapsedSeconds) this.playbackObservations.length = 0
        this.playbackObservations.push({ worldSeconds: seconds, elapsedSeconds })
        if (this.playbackObservations.length > 4) this.playbackObservations.shift()
      }
    }
    const wallSecondsPerSimulationSecond = resolveObservedWallTimeScale(this.playbackObservations, nominalWallTimeScale, realTickSeconds)
    const clockKey = [tick, playbackRateKey].join("|")
    if (this.clockKey !== clockKey) {
      this.clockKey = clockKey
      this.sampleTimeMs = this.presentationTimeMs
    }
    const key = [clockKey, idleEnabled, state?.timeline?.cursorTickNumber, state?.timeline?.readiness].join("|")
    if (this.sampleKey !== key || this.runtimeDirty) {
      this.sampleKey = key
      this.runtimeDirty = false
      const devices = new Map<string, SimulationDeviceRuntimeStatusReadModel | null>()
      this.runtimeReaction.track(() => {
        this.samples = this.layouts.map(({ region, contributors, aggregate, layoutTiers }) => {
          const runtime = running ? simulation?.queries.getPeriodicRegionRuntime(region.regionId) : null
          const legal = region.sources.some(source => !source.invalid)
          const visual = legal ? runtime?.effect ?? aggregate.effect ?? "white" : "white"
          const tier = preview ? aggregate.layers : legal ? runtime?.layers ?? 0 : 0
          const layoutTier = visual === "white" ? 0 : layoutTiers[visual]
          const directions = new Set<Direction>()
          for (const { source, direction, consumptionChannelIds, requiresPower } of contributors) {
            if (preview) {
              if (source.side !== null) directions.add(direction)
              continue
            }
            if (!running) continue
            // 设备查询也订阅公开运行状态的版本替换，覆盖暂停时同一 tick 修改物料，以及零阶恢复。
            if (!devices.has(source.entityId)) devices.set(source.entityId, simulation?.queries.getDeviceRuntimeStatus(source.entityId) ?? null)
            if (tier <= 0) continue
            const device = devices.get(source.entityId)
            if (!device || device.powerStatus === "out-of-power-range" || (requiresPower && status?.isPowerOutage)) continue
            // Legacy 非结算相位的进度布尔可能因阶段缓存清除而为假；供阵读取实际在运行的消耗和相位配方。
            if (consumptionChannelIds.length > 0
              && !consumptionChannelIds.some(channelId => device.channelRecipes[channelId]?.state === "running")) continue
            const channel = device.channelRecipes[source.channelId]
            if (channel?.state !== "running" || !channel.recipeId) continue
            const projection = input.source.registry.queries.findRecipeDefinition(channel.recipeId)?.periodicRangeConversion
            if (projection?.programId === region.formation.id) directions.add(direction)
          }
          const progress = runtime?.progressSeconds ?? 0
          const period = runtime?.periodSeconds ?? 0
          return { instance: { key: region.regionId, gridRect: region.gridRect, visual, tier, layoutTier,
            incomingDirections: [...directions], idleEnabled, elapsedSeconds, settlementOffsetSeconds: null, secondsSinceSettlement: null },
            period, progress }
        })
      })
    }
    // 相邻真实快照的标准 tick 跨度为 standardTickRate/tickRate，换算成仿真秒为 1/tickRate。
    // AI-REMOVED 2026-11-28:
    // Reason: 仿真播放每次 RAF 最多推进 100ms，连续低帧时公开仿真速度小于名义倍速。
    // Trigger: 实测闪烁中点在重载下早于真实结算。
    // Evidence: playback-owner.ts 上限与 SceneClock 的不截断时间增量。
    // Replacement: 下方按三个连续公开 tick 区间校准预测，插值仍限制在一个真实 tick 内。
    // Risk: 开播后出现的临时卡顿仍可能偏移中点。
    // Human Review: Required
    // Original code:
    // const delta = resolvePresentedTickElapsedSeconds({
    //   simulationState: state ?? null,
    //   documentStatus: status,
    //   elapsedWallSeconds: (this.presentationTimeMs - this.sampleTimeMs) / 1000,
    // })
    const sinceTickSeconds = Math.max(0, this.presentationTimeMs - this.sampleTimeMs) / 1000
    const delta = Math.min(realTickSeconds, sinceTickSeconds / wallSecondsPerSimulationSecond)
    return this.samples.map(({ instance, progress, period }) => {
      const halfSeconds = this.getTransitionHalfSeconds(instance.visual)
      const periodUnits = Math.round(period * PERIODIC_RANGE_TIME_UNITS_PER_SECOND)
      if (periodUnits <= 0 || instance.tier <= 0 || halfSeconds === null) {
        this.playbackByRegion.delete(instance.key)
        return { ...instance, elapsedSeconds }
      }
      let playback = this.playbackByRegion.get(instance.key)
      if (playback?.visual !== instance.visual || playback.period !== period) {
        playback = { visual: instance.visual, period, readyAtSeconds: elapsedSeconds, centerSeconds: null }
        this.playbackByRegion.set(instance.key, playback)
      }
      const center = playback.centerSeconds
      const sinceCenter = center === null ? null : elapsedSeconds - center
      // 开始显示后固定中点。变速和重叠的结算只影响下一段的时刻。
      if (sinceCenter !== null && sinceCenter < halfSeconds) {
        return { ...instance, elapsedSeconds, settlementOffsetSeconds: sinceCenter,
          secondsSinceSettlement: sinceCenter >= 0 ? sinceCenter : null }
      }
      let settlementOffsetSeconds: number | null = null
      if (playing && worldTimeUnits !== null && Number.isFinite(wallSecondsPerSimulationSecond)) {
        // 跳过起点早于阵列准备就绪或上段结束的结算。结算本身仍由仿真逐次处理。
        const progressUnits = Math.round(progress * PERIODIC_RANGE_TIME_UNITS_PER_SECOND)
        const nextBoundary = worldTimeUnits - progressUnits + periodUnits
        const waitSeconds = (nextBoundary - worldTimeUnits) / PERIODIC_RANGE_TIME_UNITS_PER_SECOND
        const firstCenter = elapsedSeconds + Math.max(0, waitSeconds - delta) * wallSecondsPerSimulationSecond
        const wallPeriod = periodUnits / PERIODIC_RANGE_TIME_UNITS_PER_SECOND * wallSecondsPerSimulationSecond
        const earliestCenter = Math.max(playback.readyAtSeconds + halfSeconds, (center ?? -Infinity) + 2 * halfSeconds)
        const startedBoundaries = this.startedBoundariesByRegion.get(instance.key)
        let cycles = Math.max(0, Math.ceil((earliestCenter - firstCenter) / wallPeriod))
        let worldBoundary = nextBoundary + cycles * periodUnits
        // 变速后只跳过已经播放的世界边界，更早的未播边界也可能留出完整片长。
        while (startedBoundaries?.has(worldBoundary)) {
          cycles++
          worldBoundary += periodUnits
        }
        const predictedCenter = firstCenter + cycles * wallPeriod
        settlementOffsetSeconds = elapsedSeconds - predictedCenter
        if (settlementOffsetSeconds >= -halfSeconds) {
          playback.centerSeconds = predictedCenter
          if (startedBoundaries) startedBoundaries.add(worldBoundary)
          else this.startedBoundariesByRegion.set(instance.key, new Set([worldBoundary]))
        }
      }
      return { ...instance, elapsedSeconds, settlementOffsetSeconds, secondsSinceSettlement: sinceCenter,
        settlementWakeAheadSeconds: settlementOffsetSeconds === null ? 0 : realTickSeconds * wallSecondsPerSimulationSecond }
    })
  }
}
