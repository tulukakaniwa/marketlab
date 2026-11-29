import { defineStore } from 'pinia'
import { computed, watch } from 'vue'
import lpOnchainSnapshots from '../data/lp-onchain-snapshots.json'
import { resolveLpOnchainSnapshot } from '../domain/market-data/lpOnchain.js'
import { analyzeIntradayMicrostructure } from '../domain/market-data/intradayMicrostructure.js'
import { marketSamples } from '../domain/market-data/ohlcv.js'
import { inferTdpy, normalizeInterval, resolveBarsPerYear } from '../domain/market-data/tdpy.js'
import { buildResearchSnapshot } from '../domain/formula-research/researchSnapshot.js'
import { buildDecisionGraph } from '../domain/strategy-planning/orderPlan.js'
import { buildWorkbenchSummary } from '../domain/workbench/workbenchSummary.js'
import { buildDynamicHoldingGate } from '../domain/strategy-planning/dynamicHoldingGate.js'
import { evaluateOrderLadderDiagnostics } from '../domain/strategy-planning/orderLadderDiagnostics.js'
import { resolveScopedChartStrategyId } from '../domain/strategy-planning/chartStrategyCatalog.js'
import { evaluateChartStrategy } from '../domain/strategy-planning/chartStrategyEngine.js'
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
import { useLabCursor } from '../composables/useLabCursor.js'
import { resolveCryptoPerpSnapshot, useIntradayLabState } from '../composables/useIntradayLabState.js'

const LP_SCENARIO_FIELDS = new Set([
  'lpScenarioEnabled',
  'lpScenarioStartPrice',
  'lpScenarioRangeWidth',
  'lpScenarioSkew',
  'lpScenarioLiquidity',
])

export const useLabStore = defineStore('lab', () => {
  const planning = usePlanning()
  const { input } = planning

  let cryptoFeed = null
  const data = useDataLoader(
    input,
    () => {},
    (appliedSource) => cryptoFeed?.syncStaticSource(appliedSource),
  )
  const { rows, cursor } = data
  const sourceKey = computed(() => data.source.value?.id ?? data.source.value?.symbol ?? data.source.value?.label ?? '')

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
    const raw = explicit ?? (tdpyMeta.value.basis === 'crypto' ? (cryptoFeed?.interval.value ?? '1d') : '1d')
    return normalizeInterval(raw) ?? '1d'
  })
  const isIntraday = computed(() => activeInterval.value !== '1d')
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
    perpTwap: cryptoPerpFields.value.perpTwap ?? 0,
    spotTwap: cryptoPerpFields.value.spotTwap ?? 0,
    fundingRate: cryptoPerpFields.value.fundingRate,
    perpMarkPrice: cryptoPerpFields.value.perpMarkPrice,
    indexPrice: cryptoPerpFields.value.indexPrice,
    basisBps: cryptoPerpFields.value.basisBps,
    tradingDaysPerYear: effectiveBarsPerYear.value,
    barsPerYear: effectiveBarsPerYear.value,
    interval: activeInterval.value,
    strategyProfile: input.strategyProfile,
  }))

  const marketState = useMarketState(rows, cursor, baseInput)
  const activeMarketStates = computed(() => marketState.marketStateActive.value)

  const labCursor = useLabCursor({
    rows,
    cursor,
    sourceKey,
    input,
    activeRows: marketState.activeRows,
    effectiveBarsPerYear,
  })

  cryptoFeed = useCryptoMarketFeed({
    data,
    getWasAtTail: () => rows.value.length > 0 && cursor.value >= rows.value.length - 1,
    onTailPollApplied: (latestDate, nextSource) => {
      const key = nextSource?.id ?? nextSource?.symbol ?? nextSource?.label ?? ''
      if (key && latestDate) labCursor.observationDates[key] = latestDate
    },
  })

  const cryptoPerpFields = computed(() =>
    resolveCryptoPerpSnapshot({
      source: data.source.value,
      tdpyMeta: tdpyMeta.value,
      feed: cryptoFeed.state.value,
      input,
    }),
  )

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
  const intradayMicrostructure = computed(() => {
    if (!marketState.activeRows.value.length) return []
    return analyzeIntradayMicrostructure(marketState.activeRows.value, {
      interval: activeInterval.value,
      barsPerYear: effectiveBarsPerYear.value,
      sample: data.source.value,
      marketStates: activeMarketStates.value,
    }).path
  })

  watch(
    [() => data.source.value, activeInterval, () => data.loading.value],
    ([src, , isLoading]) => {
      if (!src || isLoading) return
      const scoped = resolveScopedChartStrategyId(planning.chartStrategyId.value, { isIntraday: isIntraday.value })
      if (scoped !== planning.chartStrategyId.value) planning.setChartStrategy(scoped)
    },
    { flush: 'sync', immediate: true },
  )

  const effectiveChartStrategyId = computed(() =>
    data.source.value
      ? resolveScopedChartStrategyId(planning.chartStrategyId.value, { isIntraday: isIntraday.value })
      : planning.chartStrategyId.value,
  )

  const chartStrategy = computed(() =>
    evaluateChartStrategy({
      strategyId: effectiveChartStrategyId.value,
      rows: marketState.activeRows.value,
      costPath: marketState.costPath.value.slice(0, marketState.activeRows.value.length),
      formulaPath: marketState.formulaPath.value,
      marketStates: activeMarketStates.value,
      tradingDaysPerYear: effectiveBarsPerYear.value,
      barsPerYear: effectiveBarsPerYear.value,
      interval: activeInterval.value,
      microstructure: intradayMicrostructure.value,
      feeRate: Number.isFinite(input.replayFeeRate) && input.replayFeeRate >= 0 ? input.replayFeeRate : 0.001,
      perpTwap: effectiveInput.value.perpTwap > 0 ? effectiveInput.value.perpTwap : null,
      spotTwap: effectiveInput.value.spotTwap > 0 ? effectiveInput.value.spotTwap : null,
      fundingRate: effectiveInput.value.fundingRate,
      lpOnchain: effectiveInput.value.lpOnchainSnapshot,
      source: data.source.value,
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
  const chartOverlays = useChartOverlays()
  const priceReference = usePriceReferenceMap(
    marketState.activeRows,
    sourceKey,
    computed(() => chartOverlays.priceReferenceMap !== false),
  )

  const intradayLab = useIntradayLabState({
    data,
    activeInterval,
    barsPerYearMeta,
    effectiveBarsPerYear,
    cryptoPerpFields,
    activeRows: marketState.activeRows,
    intradayMicrostructure,
    market: marketState.market,
    formulaPath: marketState.formulaPath,
    effectiveInput,
    chartStrategy,
    orderLadderDiagnostics,
    chartOverlays,
  })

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

  function setChartOverlay(key, value) {
    if (!Object.hasOwn(chartOverlays, key)) return
    chartOverlays[key] = Boolean(value)
  }

  function setLpScenarioField(field, value) {
    if (!LP_SCENARIO_FIELDS.has(field)) return
    input[field] = field === 'lpScenarioEnabled' ? Boolean(value) : value
  }

  function setActiveLeftTab(tab) {
    if (typeof tab === 'string' && tab) planning.activeLeftTab.value = tab
  }

  function setChartStrategy(id) {
    if (data.source.value && !data.loading.value) {
      planning.setChartStrategy(resolveScopedChartStrategyId(id, { isIntraday: isIntraday.value }))
      return
    }
    planning.setChartStrategy(id)
  }

  const hover = useHoverPreview({
    rows,
    activeRows: marketState.activeRows,
    market: marketState.market,
    marketStateActive: marketState.marketStateActive,
    formulaPath: marketState.formulaPath,
    observationDate: labCursor.observationDate,
  })

  return {
    sourceKey,
    rows: data.rows,
    source: data.source,
    loading: data.loading,
    loadingSampleId: data.loadingSampleId,
    error: data.error,
    cursor: data.cursor,
    ...labCursor,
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

    intradayMicrostructure,
    ...intradayLab,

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
    setActiveLeftTab,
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
    chartStrategyId: effectiveChartStrategyId,
    chartStrategyCatalog: planning.chartStrategyCatalog,
    setChartStrategy,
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
    ...hover,
  }
})
