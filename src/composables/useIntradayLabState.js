import { computed } from 'vue'
import { classifyUtcSession } from '../domain/market-data/intradaySessions.js'
import { buildIntradayChartOverlays } from '../domain/research-visualization/intradayChartOverlays.js'
import { analyzeIntradayResonance } from '../domain/strategy-planning/intradayResonance.js'

export function resolveCryptoPerpSnapshot({ source, tdpyMeta, feed, input }) {
  const srcSymbol = String(source?.symbol ?? '').toUpperCase()
  const isCrypto = tdpyMeta?.basis === 'crypto' || tdpyMeta?.inferredBasis === 'crypto'
  const feedMatches = isCrypto && feed?.symbol && srcSymbol && feed.symbol.toUpperCase() === srcSymbol
  if (!feedMatches) {
    return {
      matched: false,
      mode: 'static',
      spotSource: null,
      perpSource: null,
      fundingRate: null,
      perpTwap: isCrypto ? positive(input?.perpTwap) : null,
      spotTwap: isCrypto ? positive(input?.spotTwap) : null,
      perpMarkPrice: null,
      indexPrice: null,
      basisBps: null,
      lastUpdatedAt: null,
      fallbackReason: '',
    }
  }
  return {
    matched: true,
    mode: feed.mode ?? 'static',
    spotSource: feed.spotSource ?? null,
    perpSource: feed.perpSource ?? null,
    fundingRate: Number.isFinite(feed.fundingRate) ? feed.fundingRate : null,
    perpTwap: positive(input?.perpTwap) ?? positive(feed.perpTwap),
    spotTwap: positive(input?.spotTwap) ?? positive(feed.spotTwap),
    perpMarkPrice: positive(feed.markPrice),
    indexPrice: positive(feed.indexPrice),
    basisBps: Number.isFinite(feed.basisBps) ? feed.basisBps : null,
    lastUpdatedAt: feed.lastUpdatedAt ?? null,
    fallbackReason: feed.fallbackReason ?? '',
  }
}

export function useIntradayLabState({
  data,
  activeInterval,
  barsPerYearMeta,
  effectiveBarsPerYear,
  cryptoPerpFields,
  activeRows,
  intradayMicrostructure,
  market,
  formulaPath,
  effectiveInput,
  chartStrategy,
  orderLadderDiagnostics,
  chartOverlays,
}) {
  const activeUtcSession = computed(() => {
    const latest = intradayMicrostructure.value.at(-1)
    const session =
      latest && latest.sessionId && latest.sessionId !== 'daily' && latest.sessionId !== 'unknown'
        ? latest
        : classifyUtcSession(Date.now(), {
            isIntraday: true,
            intervalMinutes: barsPerYearMeta.value?.intervalMinutes ?? 15,
            slotsPerDay: barsPerYearMeta.value?.barsPerDay ?? 96,
          })
    const badgeLabel =
      session.sessionId === 'off-peak' ? '盘间过渡 · 亚盘前' : (session.displaySessionLabel ?? session.sessionLabel)
    return { ...session, badgeLabel }
  })

  const intradayResonance = computed(() => {
    const latestMarket = market.value
    const latestFormula = formulaPath.value.at(-1)
    if (!positive(latestMarket?.markPrice) || !positive(latestFormula?.deltaLower)) return null
    return analyzeIntradayResonance({
      currentPrice: latestMarket.markPrice,
      deltaLow: latestFormula.deltaLower,
      deltaHigh: positive(latestFormula.deltaUpper),
      atrPercent: latestMarket.atrPercent,
      lpOnchain: effectiveInput.value?.lpOnchainSnapshot ?? null,
      source: data.source.value,
      rows: activeRows.value,
      asOfTime: activeRows.value.at(-1)?.date ?? null,
    })
  })

  const intradayChartOverlays = computed(() =>
    buildIntradayChartOverlays({
      rows: activeRows.value,
      microstructure: intradayMicrostructure.value,
      chartStrategy: chartStrategy.value,
      orderLadderDiagnostics: orderLadderDiagnostics.value,
      intradayResonance: intradayResonance.value,
      overlays: chartOverlays,
      source: {
        ...data.source.value,
        mode: cryptoPerpFields.value.matched ? cryptoPerpFields.value.mode : 'static',
        spotSource: cryptoPerpFields.value.spotSource ?? data.source.value?.source ?? null,
        perpSource: cryptoPerpFields.value.perpSource ?? null,
        fallbackReason: cryptoPerpFields.value.fallbackReason,
      },
    }),
  )

  const intradayHudTelemetry = computed(() => {
    const strat = chartStrategy.value
    const diag = strat?.diagnostics ?? null
    const latestMicro = intradayMicrostructure.value.at(-1) ?? null
    const latestFormula = formulaPath.value.at(-1) ?? null
    const ladder = orderLadderDiagnostics.value
    const firstOrderProb =
      ladder?.orders?.find((o) => Number.isFinite(o?.sqrtPassage?.fillBeforeTargetProb))?.sqrtPassage
        ?.fillBeforeTargetProb ??
      ladder?.sqrtLadderSummary?.expectedSqrtFillShare ??
      null
    return {
      strategyId: strat?.strategyId ?? 'off',
      active: Boolean(strat?.active),
      interval: activeInterval.value,
      barsPerYear: effectiveBarsPerYear.value,
      horizonBars:
        diag?.horizonBars ??
        (Number.isFinite(latestFormula?.formulaHorizonSessions)
          ? Math.ceil(latestFormula.formulaHorizonSessions)
          : null),
      halfLifeBars: diag?.halfLifeBars ?? null,
      netCarryPerBar: diag?.netCarryPerBar ?? null,
      curvatureBleedPerBar: diag?.curvatureBleedPerBar ?? null,
      carryToBleedRatio: diag?.carryToBleedRatio ?? null,
      mode: diag?.mode ?? null,
      rungs: diag?.rungs?.length ? diag.rungs : intradayChartOverlays.value.makerRungs,
      firstPassageProb: firstOrderProb,
      slotImpliedVolQuantile: diag?.slotImpliedVolQuantile ?? null,
      slotVolumeRatio: diag?.slotVolumeRatio ?? latestMicro?.slotVolumeRatio ?? null,
      resonance: diag?.resonance ?? intradayResonance.value,
      sessionLabel: activeUtcSession.value?.badgeLabel ?? null,
      provenance: intradayChartOverlays.value.provenance,
    }
  })

  return {
    activeUtcSession,
    intradayResonance,
    intradayChartOverlays,
    intradayHudTelemetry,
  }
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
