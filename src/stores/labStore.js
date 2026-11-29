import { defineStore } from 'pinia'
import { computed, watch } from 'vue'
import { buildMarketStatePath } from '../domain/market-data/cost.js'
import lpOnchainSnapshots from '../data/lp-onchain-snapshots.json'
import { resolveLpOnchainSnapshot } from '../domain/market-data/lpOnchain.js'
import { parseBarDateMs } from '../domain/market-data/barDate.js'
import { marketSamples } from '../domain/market-data/ohlcv.js'
import { inferTdpy, normalizeInterval, resolveBarsPerYear } from '../domain/market-data/tdpy.js'
import { buildResearchSnapshot } from '../domain/formula-research/researchSnapshot.js'
import { buildDecisionGraph } from '../domain/strategy-planning/orderPlan.js'
import { useDataLoader } from '../composables/useDataLoader.js'
import { useCryptoMarketFeed } from '../composables/useCryptoMarketFeed.js'
import { useHoverPreview } from '../composables/useHoverPreview.js'
import { useMarketState } from '../composables/useMarketState.js'
import { useCausalModel } from '../composables/useCausalModel.js'
import { usePriceReferenceMap } from '../composables/usePriceReferenceMap.js'
import { useMarketCenters } from '../composables/useMarketCenters.js'
import { useReplay } from '../composables/useReplay.js'
import { usePlanning, buildExecutionBrief } from '../composables/usePlanning.js'
import { useChartOverlays } from '../composables/useChartOverlays.js'
import { persistedReactive } from '../composables/usePersisted.js'
import { buildWorkbenchSummary } from '../domain/workbench/workbenchSummary.js'
import { buildDynamicHoldingGate } from '../domain/strategy-planning/dynamicHoldingGate.js'
import { evaluateOrderLadderDiagnostics } from '../domain/strategy-planning/orderLadderDiagnostics.js'
import { evaluateChartStrategy } from '../domain/strategy-planning/chartStrategyEngine.js'

const LP_SCENARIO_FIELDS = new Set([
  'lpScenarioEnabled',
  'lpScenarioStartPrice',
  'lpScenarioRangeWidth',
  'lpScenarioSkew',
  'lpScenarioLiquidity',
])

/**
 * Lab 工作台 facade store
 *
 * 依赖图（线性，无循环）：
 *   planning.input
 *     → data (rows/cursor) + cryptoFeed
 *     → baseInput (barsPerYear) → marketState
 *     → optional replayResearch
 *     → effectiveInput → planningGraph + researchGraph → executionBrief
 */
export const useLabStore = defineStore('lab', () => {
  const planning = usePlanning()
  const { input } = planning

  const observationDates = persistedReactive('lab.observationDates.v1', {})
  let cryptoFeed = null
  const data = useDataLoader(
    input,
    () => {},
    (appliedSource) => cryptoFeed?.syncStaticSource(appliedSource),
  )
  const { rows, cursor } = data
  const sourceKey = computed(() => data.source.value?.id ?? data.source.value?.symbol ?? data.source.value?.label ?? '')
  const observationDate = computed(() => (sourceKey.value ? (observationDates[sourceKey.value] ?? '') : ''))

  cryptoFeed = useCryptoMarketFeed({
    data,
    getWasAtTail: () => rows.value.length > 0 && cursor.value >= rows.value.length - 1,
    onTailPollApplied: (latestDate, nextSource) => {
      const key = nextSource?.id ?? nextSource?.symbol ?? nextSource?.label ?? ''
      if (key && latestDate) observationDates[key] = latestDate
    },
  })

  // tdpy & barsPerYear：日线保持原值，日内按真实交易分钟数精确折算
  const inferredTdpyMeta = computed(() => inferTdpy(data.source.value))
  const tdpyOverrideKey = computed(
    () => data.source.value?.symbol ?? data.source.value?.id ?? data.source.value?.label ?? '',
  )
  const tdpyMeta = computed(() => {
    const key = tdpyOverrideKey.value
    const override = key ? planning.tdpyOverride[key] : null
    if (Number.isFinite(override) && override > 0) {
      return {
        value: override,
        basis: 'explicit-override',
        label: `手动覆盖 ${override}`,
        inferredBasis: inferredTdpyMeta.value.basis,
      }
    }
    return inferredTdpyMeta.value
  })
  const effectiveTdpy = computed(() => tdpyMeta.value.value)
  const activeInterval = computed(() => {
    const explicit = data.source.value?.interval ?? data.source.value?.timeframe
    const raw = explicit ?? (tdpyMeta.value.basis === 'crypto' ? cryptoFeed.interval.value : '1d')
    return normalizeInterval(raw) ?? '1d'
  })
  const barsPerYearMeta = computed(() =>
    resolveBarsPerYear({
      sample: data.source.value,
      interval: activeInterval.value,
      tradingDaysPerYear: effectiveTdpy.value,
    }),
  )
  const effectiveBarsPerYear = computed(() => barsPerYearMeta.value.barsPerYear)

  const baseInput = computed(() => ({
    ...input,
    tradingDaysPerYear: effectiveBarsPerYear.value,
    barsPerYear: effectiveBarsPerYear.value,
    interval: activeInterval.value,
    strategyProfile: input.strategyProfile,
  }))

  const marketState = useMarketState(rows, cursor, baseInput)
  const activeMarketStates = computed(() => marketState.marketStateActive.value)
  const causalModel = useCausalModel(marketState.activeRows, effectiveBarsPerYear, sourceKey)
  const causalPath = computed(() => causalModel.snapshot.value?.chartPath ?? [])
  const marketCenters = useMarketCenters(marketState.activeRows, sourceKey)
  const centerPath = computed(() => marketCenters.snapshot.value?.chartPath ?? [])

  const replayLayer = useReplay(marketState.activeRows, input, baseInput, activeMarketStates, planning.featureFlags)

  const dynamicHoldingGate = computed(() => {
    const formulaPoint = marketState.formulaPath.value.at(-1)
    return buildDynamicHoldingGate({
      market: marketState.market.value,
      rows: marketState.activeRows.value,
      formulaPoint,
      tradingDaysPerYear: effectiveBarsPerYear.value,
    })
  })

  const effectiveInput = computed(() => {
    const formulaPoint = marketState.formulaPath.value.at(-1)
    return {
      ...baseInput.value,
      formulaHorizonSessions: formulaPoint?.formulaHorizonSessions ?? null,
      formulaRecoveryFraction: formulaPoint?.recoveryFraction ?? null,
      formulaHorizonState: formulaPoint?.fieldStates?.formulaHorizonSessions ?? null,
      modelVersion: formulaPoint?.modelVersion ?? marketState.market.value?.modelVersion ?? null,
      dynamicHoldingGate: dynamicHoldingGate.value,
      lpOnchainSnapshot: resolveLpOnchainSnapshot(data.source.value, lpOnchainSnapshots),
      strategyProfile:
        planning.featureFlags.replayAccount && planning.featureFlags.replayAutoProfile
          ? replayLayer.recommendedProfile.value.id
          : input.strategyProfile,
    }
  })

  const planningGraph = computed(() =>
    buildDecisionGraph({
      market: marketState.market.value,
      input: effectiveInput.value,
    }),
  )
  const researchGraph = computed(() => {
    if (!marketState.market.value || !planningGraph.value?.inputs) return null
    const visibleRows = marketState.activeRows.value
    const visibleCostPath = marketState.costPath.value.slice(0, visibleRows.length)
    return buildResearchSnapshot({
      market: marketState.market.value,
      input: effectiveInput.value,
      executable: planningGraph.value,
      rows: visibleRows,
      costPath: visibleCostPath,
    })
  })
  const orderLadderDiagnostics = computed(() =>
    evaluateOrderLadderDiagnostics({
      orders: planningGraph.value?.plan?.primaryOrders ?? [],
      side: planningGraph.value?.position?.side ?? null,
      markPrice: marketState.market.value?.markPrice ?? null,
      addToPrice: planningGraph.value?.position?.addToPrice ?? null,
      stopPrice: planningGraph.value?.position?.stopPrice ?? null,
      targetPrice: planningGraph.value?.position?.targetPrice ?? null,
      horizonSessions:
        planningGraph.value?.position?.formulaHorizonSessions ??
        planningGraph.value?.inputs?.formulaHorizonSessions ??
        null,
      causalState: causalModel.snapshot.value?.state ?? null,
    }),
  )
  const graph = computed(() => ({
    ...planningGraph.value,
    ...(researchGraph.value ?? {}),
    research: researchGraph.value,
    orderLadderDiagnostics: orderLadderDiagnostics.value,
    causalModel: causalModel.snapshot.value,
    causalModelQuery: causalModel.queryState.value,
    marketCenters: marketCenters.snapshot.value,
    marketCentersQuery: marketCenters.queryState.value,
  }))

  const executionBrief = computed(() => buildExecutionBrief(graph.value))
  const chartStrategy = computed(() =>
    evaluateChartStrategy({
      strategyId: planning.chartStrategyId.value,
      rows: marketState.activeRows.value,
      costPath: marketState.costPath.value.slice(0, marketState.activeRows.value.length),
      formulaPath: marketState.formulaPath.value,
      marketStates: activeMarketStates.value,
      tradingDaysPerYear: effectiveBarsPerYear.value,
      feeRate: Number.isFinite(input.replayFeeRate) && input.replayFeeRate >= 0 ? input.replayFeeRate : 0.001,
    }),
  )
  const workbenchSummary = computed(() =>
    buildWorkbenchSummary({
      source: data.source.value,
      rows: marketState.activeRows.value,
      graph: graph.value,
    }),
  )

  const sourceLabel = computed(() => data.source.value?.label ?? '未载入')

  watch(rows, (next) => {
    if (!next.length) return
    const savedDate = observationDate.value
    const index = savedDate ? findDateIndex(next, savedDate) : next.length - 1
    setCursorIndex(index)
  })

  function syncInputFromCursor() {
    const currentRows = rows.value.slice(0, cursor.value + 1)
    if (!currentRows.length) return
    const market = buildMarketStatePath(currentRows, effectiveBarsPerYear.value).at(-1)
    if (!market) return
    const digits = priceDecimals(market.markPrice)
    input.entryPrice = round(market.markPrice, digits)
    input.iv = round(market.annualVol, 4)
    input.ivSource = 'historical-realized-scenario'
    input.strikePrice = round(market.markPrice * 1.05, digits)
    if (samePrice(input.perpTwap, market.markPrice) && samePrice(input.spotTwap, market.costAnchor)) {
      input.perpTwap = 0
      input.spotTwap = 0
    }
  }

  function setCursorIndex(index) {
    const currentRows = rows.value
    if (!currentRows.length) return
    const next = clampIndex(index, currentRows.length)
    cursor.value = next
    if (sourceKey.value) observationDates[sourceKey.value] = currentRows[next]?.date ?? ''
    syncInputFromCursor()
  }

  function setObservationDate(date) {
    if (!date) return useLatestObservation()
    if (sourceKey.value) observationDates[sourceKey.value] = date
    if (rows.value.length) setCursorIndex(findDateIndex(rows.value, date))
  }

  function useLatestObservation() {
    if (!rows.value.length) return
    setCursorIndex(rows.value.length - 1)
  }

  function useCursorCloseAsEntry() {
    const close = marketState.activeRows.value.at(-1)?.close
    if (Number.isFinite(close) && close > 0) input.entryPrice = round(close, priceDecimals(close))
  }

  function selectSample(sample) {
    return data.loadSample(sample)
  }

  function retryLast() {
    const sample = data.error.value?.sample
    if (sample?.id?.startsWith('crypto-') && sample?.symbol) {
      return cryptoFeed.loadCryptoMarket({ symbol: sample.symbol, interval: sample.interval })
    }
    return data.retryLast()
  }

  const chartOverlays = useChartOverlays()
  const priceReference = usePriceReferenceMap(
    marketState.activeRows,
    sourceKey,
    computed(() => chartOverlays.priceReferenceMap !== false),
  )

  function setChartOverlay(key, value) {
    if (!Object.hasOwn(chartOverlays, key)) return
    chartOverlays[key] = Boolean(value)
  }

  function setLpScenarioField(field, value) {
    if (!LP_SCENARIO_FIELDS.has(field)) return
    input[field] = field === 'lpScenarioEnabled' ? Boolean(value) : value
  }

  const hover = useHoverPreview({
    rows,
    activeRows: marketState.activeRows,
    market: marketState.market,
    marketStateActive: marketState.marketStateActive,
    formulaPath: marketState.formulaPath,
    observationDate,
  })

  return {
    sourceKey,
    rows: data.rows,
    source: data.source,
    loading: data.loading,
    loadingSampleId: data.loadingSampleId,
    error: data.error,
    cursor: data.cursor,
    observationDate,
    observationDates,
    setCursorIndex,
    setObservationDate,
    useLatestObservation,
    loadBtcHistory: data.loadBtcHistory,
    loadSample: data.loadSample,
    selectSample,
    retryLast,
    dismissError: data.dismissError,
    importText: data.importText,
    sourceLabel,
    marketSamples,

    activeInterval,
    barsPerYearMeta,
    effectiveBarsPerYear,
    cryptoFeedState: cryptoFeed.state,
    cryptoPresets: cryptoFeed.presets,
    cryptoAutoPoll: cryptoFeed.autoPoll,
    cryptoPollMs: cryptoFeed.pollMs,
    loadCryptoMarket: cryptoFeed.loadCryptoMarket,
    setIntradayInterval: cryptoFeed.setIntradayInterval,
    loadCustomCryptoPair: cryptoFeed.loadCustomCryptoPair,
    refreshCryptoFeed: cryptoFeed.refreshCryptoFeed,
    setCryptoAutoPoll: cryptoFeed.setAutoPoll,

    tdpyMeta,
    effectiveTdpy,
    tdpyOverrideKey,
    setTdpyOverride: planning.setTdpyOverride,
    clearTdpyOverride: planning.clearTdpyOverride,
    setPathUsesScenarioInputs: planning.setPathUsesScenarioInputs,
    setInputField: planning.setInputField,
    patchInput: planning.patchInput,
    setFeatureFlag: planning.setFeatureFlag,
    setLpScenarioField,
    tdpyOverride: planning.tdpyOverride,

    activeRows: marketState.activeRows,
    market: marketState.market,
    costPath: marketState.costPath,
    formulaPath: marketState.formulaPath,
    causalPath,
    centerPath,
    priceReferenceMap: priceReference.snapshot,
    priceReferenceQuery: priceReference.queryState,
    centerConfig: marketCenters.config,
    setCenterInput: marketCenters.setInput,
    dynamicHoldingGate,

    input: planning.input,
    featureFlags: planning.featureFlags,
    baseInput,
    effectiveInput,
    graph,
    executionBrief,
    workbenchSummary,
    activeFormula: planning.activeFormula,
    activeFormulaId: planning.activeFormulaId,
    activeCapability: planning.activeCapability,
    activeCapabilityId: planning.activeCapabilityId,
    activeCapabilityStages: planning.activeCapabilityStages,
    formulaCapabilities: planning.formulaCapabilities,
    strategyProfileList: planning.strategyProfileList,
    chartStrategyId: planning.chartStrategyId,
    chartStrategyCatalog: planning.chartStrategyCatalog,
    setChartStrategy: planning.setChartStrategy,
    chartStrategy,
    selectCapability: planning.selectCapability,
    selectFormula: planning.selectFormula,

    leftPanelOpen: planning.leftPanelOpen,
    rightPanelOpen: planning.rightPanelOpen,
    activeLeftTab: planning.activeLeftTab,
    toggleLeftPanel: planning.toggleLeftPanel,
    toggleRightPanel: planning.toggleRightPanel,
    leftPanelW: planning.leftPanelW,
    rightPanelW: planning.rightPanelW,
    setLeftPanelW: planning.setLeftPanelW,
    setRightPanelW: planning.setRightPanelW,
    resetLeftPanelW: planning.resetLeftPanelW,
    resetRightPanelW: planning.resetRightPanelW,
    chartOverlays,
    setChartOverlay,

    profileReplays: replayLayer.profileReplays,
    recommendedProfile: replayLayer.recommendedProfile,
    replay: replayLayer.replay,

    useCursorCloseAsEntry,
    ...hover,
  }
})

function priceDecimals(value) {
  if (!Number.isFinite(value) || value <= 0) return 2
  if (value >= 100) return 2
  if (value >= 1) return 4
  return 6
}

function round(value, digits) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : 0
}

function samePrice(left, right) {
  if (!Number.isFinite(left) || !Number.isFinite(right)) return false
  const digits = priceDecimals(right)
  const tol = Math.pow(10, -digits) * 0.5
  return Math.abs(left - round(right, digits)) < tol
}

function clampIndex(index, length) {
  const n = Number(index)
  if (!Number.isFinite(n)) return Math.max(0, length - 1)
  return Math.max(0, Math.min(length - 1, Math.round(n)))
}

function findDateIndex(rows, date) {
  const exact = rows.findIndex((row) => row.date === date)
  if (exact >= 0) return exact
  const targetMs = parseBarDateMs(date)
  if (Number.isFinite(targetMs)) {
    const exactMs = rows.findIndex((row) => parseBarDateMs(row.date) === targetMs)
    if (exactMs >= 0) return exactMs
    const nextMs = rows.findIndex((row) => parseBarDateMs(row.date) > targetMs)
    if (nextMs === -1) return Math.max(0, rows.length - 1)
    return nextMs === 0 ? 0 : nextMs - 1
  }
  const next = rows.findIndex((row) => row.date > date)
  if (next === -1) return Math.max(0, rows.length - 1)
  return next === 0 ? 0 : next - 1
}
