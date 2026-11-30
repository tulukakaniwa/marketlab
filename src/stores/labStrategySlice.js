import { computed, reactive, ref, watch } from 'vue'
import lpOnchainSnapshots from '../data/lp-onchain-snapshots.json'
import { resolveLpOnchainSnapshot } from '../domain/market-data/lpOnchain.js'
import { buildResearchSnapshot } from '../domain/formula-research/researchSnapshot.js'
import { evaluateAllFormulaPrds, FORMULA_PRD_IDS } from '../domain/formula-research/formulaPrdCatalog.js'
import { buildLiveWorkbenchPrdSnapshot } from '../domain/formula-research/livePrdSnapshot.js'
import { buildDecisionGraph } from '../domain/strategy-planning/orderPlan.js'
import { buildDynamicHoldingGate } from '../domain/strategy-planning/dynamicHoldingGate.js'
import { evaluateOrderLadderDiagnostics } from '../domain/strategy-planning/orderLadderDiagnostics.js'
import { resolveScopedChartStrategyId } from '../domain/strategy-planning/chartStrategyCatalog.js'
import { evaluateChartStrategy } from '../domain/strategy-planning/chartStrategyEngine.js'
import { buildWorkbenchSummary } from '../domain/workbench/workbenchSummary.js'
import { buildExecutionBrief } from '../composables/usePlanning.js'
import { useReplay } from '../composables/useReplay.js'
import { useChartOverlays } from '../composables/useChartOverlays.js'
import { useIntradayLabState } from '../composables/useIntradayLabState.js'

const LP_SCENARIO_FIELDS = new Set([
  'lpScenarioEnabled',
  'lpScenarioStartPrice',
  'lpScenarioRangeWidth',
  'lpScenarioSkew',
  'lpScenarioLiquidity',
])

export function createLabStrategySlice(planning, marketSlice, { getWoodburyDiagnostics } = {}) {
  const { input } = planning
  const replayLayer = useReplay(
    marketSlice.activeRows,
    input,
    marketSlice.baseInput,
    marketSlice.marketStateActive,
    planning.featureFlags,
  )

  const dynamicHoldingGate = computed(() => {
    const formulaPoint = marketSlice.formulaPath.value.at(-1)
    return buildDynamicHoldingGate({
      market: marketSlice.market.value,
      rows: marketSlice.activeRows.value,
      formulaPoint,
      tradingDaysPerYear: marketSlice.effectiveBarsPerYear.value,
    })
  })

  const effectiveInput = computed(() => {
    const formulaPoint = marketSlice.formulaPath.value.at(-1)
    return {
      ...marketSlice.baseInput.value,
      formulaHorizonSessions: formulaPoint?.formulaHorizonSessions ?? null,
      formulaRecoveryFraction: formulaPoint?.recoveryFraction ?? null,
      formulaHorizonState: formulaPoint?.fieldStates?.formulaHorizonSessions ?? null,
      modelVersion: formulaPoint?.modelVersion ?? marketSlice.market.value?.modelVersion ?? null,
      dynamicHoldingGate: dynamicHoldingGate.value,
      lpOnchainSnapshot: resolveLpOnchainSnapshot(marketSlice.source.value, lpOnchainSnapshots),
      strategyProfile:
        planning.featureFlags.replayAccount && planning.featureFlags.replayAutoProfile
          ? replayLayer.recommendedProfile.value.id
          : input.strategyProfile,
    }
  })

  const planningGraph = computed(() =>
    buildDecisionGraph({
      market: marketSlice.market.value,
      input: effectiveInput.value,
    }),
  )

  const researchGraph = computed(() => {
    if (!marketSlice.market.value || !planningGraph.value?.inputs) return null
    const visibleRows = marketSlice.activeRows.value
    const visibleCostPath = marketSlice.costPath.value.slice(0, visibleRows.length)
    return buildResearchSnapshot({
      market: marketSlice.market.value,
      input: effectiveInput.value,
      executable: planningGraph.value,
      rows: visibleRows,
      costPath: visibleCostPath,
    })
  })

  const orderLadderDiagnostics = computed(() => {
    const latestMr =
      marketSlice.formulaPath.value.at(-1)?.fieldStates?.formulaHorizonSessions?.context?.meanReversion ?? null
    const sigmaAnnual = marketSlice.market.value?.yangZhangAnnualVol ?? marketSlice.market.value?.annualVol ?? null
    return evaluateOrderLadderDiagnostics({
      orders: planningGraph.value?.plan?.primaryOrders ?? [],
      side: planningGraph.value?.position?.side ?? null,
      markPrice: marketSlice.market.value?.markPrice ?? null,
      addToPrice: planningGraph.value?.position?.addToPrice ?? null,
      stopPrice: planningGraph.value?.position?.stopPrice ?? null,
      targetPrice: planningGraph.value?.position?.targetPrice ?? null,
      anchorPrice: marketSlice.market.value?.costAnchor ?? null,
      horizonSessions:
        planningGraph.value?.position?.formulaHorizonSessions ??
        planningGraph.value?.inputs?.formulaHorizonSessions ??
        null,
      sigmaAnnual,
      sigmaYzBar: marketSlice.market.value?.yangZhangSigmaBar ?? 0,
      barsPerYear: marketSlice.effectiveBarsPerYear.value ?? 365,
      kappaP: Number.isFinite(latestMr?.kappaPAdj) && latestMr.kappaPAdj > 0 ? latestMr.kappaPAdj : null,
      muA: Number.isFinite(latestMr?.muA) ? latestMr.muA : 0,
      fundingRate: Number.isFinite(effectiveInput.value.fundingRate) ? effectiveInput.value.fundingRate : 0,
      roundtripFeeRate: Number.isFinite(input.replayFeeRate) && input.replayFeeRate >= 0 ? input.replayFeeRate : 0,
    })
  })

  const graph = computed(() => ({
    ...planningGraph.value,
    ...(researchGraph.value ?? {}),
    research: researchGraph.value,
    orderLadderDiagnostics: orderLadderDiagnostics.value,
  }))

  const executionBrief = computed(() => buildExecutionBrief(graph.value))

  watch(
    [() => marketSlice.source.value, marketSlice.activeInterval, () => marketSlice.loading.value],
    ([src, , isLoading]) => {
      if (!src || isLoading) return
      const scoped = resolveScopedChartStrategyId(planning.chartStrategyId.value, {
        isIntraday: marketSlice.isIntraday.value,
      })
      if (scoped !== planning.chartStrategyId.value) planning.setChartStrategy(scoped)
    },
    { flush: 'sync', immediate: true },
  )

  const effectiveChartStrategyId = computed(() =>
    marketSlice.source.value
      ? resolveScopedChartStrategyId(planning.chartStrategyId.value, {
          isIntraday: marketSlice.isIntraday.value,
        })
      : planning.chartStrategyId.value,
  )

  const chartStrategy = computed(() =>
    evaluateChartStrategy({
      strategyId: effectiveChartStrategyId.value,
      rows: marketSlice.activeRows.value,
      costPath: marketSlice.costPath.value.slice(0, marketSlice.activeRows.value.length),
      formulaPath: marketSlice.formulaPath.value,
      marketStates: marketSlice.marketStateActive.value,
      tradingDaysPerYear: marketSlice.effectiveBarsPerYear.value,
      barsPerYear: marketSlice.effectiveBarsPerYear.value,
      interval: marketSlice.activeInterval.value,
      microstructure: marketSlice.intradayMicrostructure.value,
      feeRate: Number.isFinite(input.replayFeeRate) && input.replayFeeRate >= 0 ? input.replayFeeRate : 0.001,
      perpTwap: effectiveInput.value.perpTwap > 0 ? effectiveInput.value.perpTwap : null,
      spotTwap: effectiveInput.value.spotTwap > 0 ? effectiveInput.value.spotTwap : null,
      fundingRate: effectiveInput.value.fundingRate,
      lpOnchain: effectiveInput.value.lpOnchainSnapshot,
      source: marketSlice.source.value,
    }),
  )

  const workbenchSummary = computed(() =>
    buildWorkbenchSummary({
      source: marketSlice.source.value,
      rows: marketSlice.activeRows.value,
      graph: graph.value,
    }),
  )

  const chartOverlays = useChartOverlays()
  const intradayLab = useIntradayLabState({
    data: marketSlice.data,
    activeInterval: marketSlice.activeInterval,
    barsPerYearMeta: marketSlice.barsPerYearMeta,
    effectiveBarsPerYear: marketSlice.effectiveBarsPerYear,
    cryptoPerpFields: marketSlice.cryptoPerpFields,
    activeRows: marketSlice.activeRows,
    intradayMicrostructure: marketSlice.intradayMicrostructure,
    market: marketSlice.market,
    formulaPath: marketSlice.formulaPath,
    effectiveInput,
    chartStrategy,
    orderLadderDiagnostics,
    chartOverlays,
  })

  const overlayMutationSeq = ref(0)
  const chartOverlayRevision = computed(
    () =>
      `${overlayMutationSeq.value}:${marketSlice.sourceKey.value}:${marketSlice.cursor.value}:${effectiveChartStrategyId.value}:${input.costHalfLifeBars}:${input.deltaSlope}:${input.iv}:${input.deltaBandMode}:${input.chartLineWidth}:${input.chartBandFill ? 1 : 0}:${input.chartLadderSpan}:${intradayLab.intradayChartOverlays.value.makerRungs.length}:${Object.values(
        chartOverlays,
      )
        .map((v) => (v ? 1 : 0))
        .join('')}`,
  )

  const formulaPerspectives = reactive(Object.fromEntries(FORMULA_PRD_IDS.map((id) => [id, null])))

  const formulaPrds = computed(() => {
    const snapshot = buildLiveWorkbenchPrdSnapshot({
      market: marketSlice.market.value,
      rows: marketSlice.activeRows.value,
      graph: graph.value,
      formulaPath: marketSlice.formulaPath.value,
      chartStrategy: chartStrategy.value,
      researchGraph: researchGraph.value,
      intradayHudTelemetry: intradayLab.intradayHudTelemetry.value,
      makerRungs: intradayLab.intradayChartOverlays.value?.makerRungs,
      orderLadderDiagnostics: orderLadderDiagnostics.value,
      woodburyDiagnostics: getWoodburyDiagnostics?.() ?? null,
      effectiveInput: effectiveInput.value,
      barsPerYear: marketSlice.effectiveBarsPerYear.value,
    })
    return evaluateAllFormulaPrds(snapshot, formulaPerspectives)
  })

  function setFormulaPerspective(formulaId, perspectiveId) {
    if (!FORMULA_PRD_IDS.includes(formulaId)) return
    formulaPerspectives[formulaId] = typeof perspectiveId === 'string' && perspectiveId ? perspectiveId : null
  }

  function setChartOverlay(key, value) {
    if (!Object.hasOwn(chartOverlays, key)) return
    chartOverlays[key] = Boolean(value)
    overlayMutationSeq.value += 1
  }

  function setLpScenarioField(field, value) {
    if (!LP_SCENARIO_FIELDS.has(field)) return
    input[field] = field === 'lpScenarioEnabled' ? Boolean(value) : value
    overlayMutationSeq.value += 1
  }

  function setActiveLeftTab(tab) {
    if (typeof tab === 'string' && tab) planning.activeLeftTab.value = tab
  }

  function setChartStrategy(id) {
    if (marketSlice.source.value && !marketSlice.loading.value) {
      planning.setChartStrategy(resolveScopedChartStrategyId(id, { isIntraday: marketSlice.isIntraday.value }))
    } else {
      planning.setChartStrategy(id)
    }
    overlayMutationSeq.value += 1
  }

  return {
    dynamicHoldingGate,
    effectiveInput,
    planningGraph,
    researchGraph,
    orderLadderDiagnostics,
    graph,
    executionBrief,
    workbenchSummary,
    effectiveChartStrategyId,
    chartStrategyId: effectiveChartStrategyId,
    chartStrategy,
    chartOverlays,
    chartOverlayRevision,
    formulaPerspectives,
    formulaPrds,
    setFormulaPerspective,
    setChartOverlay,
    setLpScenarioField,
    setActiveLeftTab,
    setChartStrategy,
    setChartStrategyId: setChartStrategy,
    profileReplays: replayLayer.profileReplays,
    recommendedProfile: replayLayer.recommendedProfile,
    replay: replayLayer.replay,
    ...intradayLab,
  }
}
