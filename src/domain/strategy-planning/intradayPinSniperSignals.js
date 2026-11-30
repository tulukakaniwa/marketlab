import { getDeltaBands } from '../formulas/options.js'
import { decomposeAnchoredMeanReversion } from '../formulas/orthogonalMeanReversion.js'
import { deriveFiniteQuantileHorizon } from '../formulas/recoveryHorizonAudit.js'
import { optimizeConditionalLadderWeights } from './conditionalLadderOptimizer.js'
import { resolveSignalResonance } from './intradayResonance.js'
import { clampStopPrice, deriveSqrtPriceLadderRungs, evaluateFeeBarrier } from './makerLadderExecution.js'

const DEFAULT_PIN_RECOVERY_QUANTILE = 0.68
const DEFAULT_PIN_LOCK_FRACTION = 0.38
const DEFAULT_PIN_MAX_RHO = 0.92
const INTRADAY_MR_LOOKBACK_BARS = 288

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Strategy 1 (intraday-pin-sniper) bidirectional plan builder:
 * Supports both panic-dip longs ('buy') and euphoric-top shorts ('sell'),
 * enforcing 0.15 < rho < 0.92, GetDelta band pierce, q ≈ 0.68 finite horizon,
 * 6*f & R/R >= 1.6 fee barrier, and path-conditioned optimal ladder weights w*.
 */
export function buildPinSniperTradePlan({
  side = 'buy',
  signalClose,
  sessionVwap = null,
  anchorPrice = null,
  deltaLow = null,
  deltaHigh = null,
  low = null,
  high = null,
  floorPrice = null,
  ceilingPrice = null,
  halfLifeBars = null,
  halfLifeSessions = null,
  rho = null,
  maxRho = DEFAULT_PIN_MAX_RHO,
  kappaP = null,
  muA = 0,
  stopPrice = null,
  maxRiskDistance = 0.12,
  recoveryQuantile = DEFAULT_PIN_RECOVERY_QUANTILE,
  ratchetLockFraction = DEFAULT_PIN_LOCK_FRACTION,
  feeRate = 0.001,
  slippageRate = 0,
  fundingRate = 0,
  annualVol = null,
  sigmaAnnual = null,
  sigmaYzBar = null,
  barsPerYear = null,
  resonance = null,
} = {}) {
  const safeSide = side === 'sell' ? 'sell' : 'buy'
  const close = positive(signalClose)
  const resolvedAnchor = positive(sessionVwap) ?? positive(anchorPrice)
  if (!close || !resolvedAnchor) return { eligible: false, reason: 'missing-price-or-anchor' }
  if (safeSide === 'buy' && resolvedAnchor <= close) return { eligible: false, reason: 'no-discount-to-session-vwap' }
  if (safeSide === 'sell' && resolvedAnchor >= close) return { eligible: false, reason: 'no-premium-over-session-vwap' }
  if (rho !== null && rho !== undefined && (!Number.isFinite(rho) || rho <= 0.15 || rho >= maxRho)) {
    return { eligible: false, reason: 'rho-outside-monotonic-band' }
  }

  const resolvedDeltaLow = positive(deltaLow)
  const resolvedDeltaHigh = positive(deltaHigh)
  if (safeSide === 'buy' && resolvedDeltaLow !== null) {
    const sweepLow = positive(low) !== null ? Math.min(close, positive(low)) : close
    if (sweepLow > resolvedDeltaLow) return { eligible: false, reason: 'not-pierced-delta-low' }
  }
  if (safeSide === 'sell' && resolvedDeltaHigh !== null) {
    const sweepHigh = positive(high) !== null ? Math.max(close, positive(high)) : close
    if (sweepHigh < resolvedDeltaHigh) return { eligible: false, reason: 'not-pierced-delta-high' }
  }

  const hl = positive(halfLifeBars) ?? positive(halfLifeSessions)
  if (!hl) return { eligible: false, reason: 'missing-half-life' }

  const resolvedVol = positive(annualVol) ?? positive(sigmaAnnual)
  const resolvedBars = positive(barsPerYear) ?? 35040
  const horizon = deriveFiniteQuantileHorizon({
    entryPrice: close,
    anchorPrice: resolvedAnchor,
    recoveryFraction: recoveryQuantile,
    halfLifeBars: hl,
    side: safeSide === 'buy' ? 'long' : 'short',
    annualVol: resolvedVol,
    barsPerYear: positive(barsPerYear),
    minQuantile: 0.01,
    maxQuantile: 0.99,
  })
  if (!horizon?.eligible) return { eligible: false, reason: horizon?.reason ?? 'horizon-ineligible' }

  const candidateStop = positive(stopPrice) ?? (safeSide === 'buy' ? positive(low) : positive(high))
  const clampedStop = clampStopPrice({ side: safeSide, entryPrice: close, candidateStop, maxRiskDistance })
  const validStop = safeSide === 'buy' ? clampedStop && clampedStop < close : clampedStop && clampedStop > close
  if (!validStop) return { eligible: false, reason: 'invalid-stop-price' }

  let baseRungs
  let ladderBound
  if (safeSide === 'buy') {
    const defaultFloor =
      positive(low) && positive(low) < close ? Math.max(clampedStop * (1 + 1e-6), low) : 0.5 * (close + clampedStop)
    ladderBound = Math.max(clampedStop * (1 + 1e-6), Math.min(close * (1 - 1e-6), positive(floorPrice) ?? defaultFloor))
    baseRungs = deriveSqrtPriceLadderRungs({ signalClose: close, floorPrice: ladderBound, side: 'buy' })
  } else {
    const defaultCeiling =
      positive(high) && positive(high) > close ? Math.min(clampedStop * (1 - 1e-6), high) : 0.5 * (close + clampedStop)
    ladderBound = Math.min(
      clampedStop * (1 - 1e-6),
      Math.max(close * (1 + 1e-6), positive(ceilingPrice) ?? defaultCeiling),
    )
    baseRungs = deriveSqrtPriceLadderRungs({ signalClose: close, ceilingPrice: ladderBound, side: 'sell' })
  }
  if (!baseRungs.length) return { eligible: false, reason: 'invalid-ladder-bounds' }

  const targetPrice = horizon.targetPrice
  const effKappaP = Number.isFinite(kappaP) && kappaP > 0 ? kappaP : Math.LN2 / hl
  const effSigmaAnnual = resolvedVol ?? 0.45
  const opt = optimizeConditionalLadderWeights({
    side: safeSide,
    spotPrice: close,
    rungs: baseRungs,
    targetPrice,
    stopPrice: clampedStop,
    anchorPrice: resolvedAnchor,
    kappaP: effKappaP,
    muA: Number.isFinite(muA) ? muA : 0,
    sigmaAnnual: effSigmaAnnual,
    barsPerYear: resolvedBars,
    fundingRate,
    feeRate,
    slippageRate,
  })
  if (opt.allBlocked) return { eligible: false, reason: 'conditional-ladder-blocked', ladderOptimization: opt }

  const rungs = baseRungs.map((r, idx) => ({
    ...r,
    weight: opt.weights[idx],
    fillProb: opt.rungMetrics[idx].fillProb,
    conditionalWinProb: opt.rungMetrics[idx].conditionalWinProb,
    netMarginalExpectation: opt.rungMetrics[idx].netMarginalExpectation,
    blocked: opt.rungMetrics[idx].blocked,
  }))
  const weightedLimitEntry = rungs.reduce((sum, rung) => sum + rung.limitPrice * rung.weight, 0)
  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: weightedLimitEntry,
    targetPrice,
    stopPrice: clampedStop,
    side: safeSide,
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return { eligible: false, reason: 'fee-or-rr-barrier', feeBarrier: barrier }

  return {
    eligible: true,
    leg: 'intraday-pin-sniper',
    legLabel: safeSide === 'buy' ? '偏离承接' : '溢价回落',
    side: safeSide,
    signalClose: close,
    anchorPrice: resolvedAnchor,
    deltaLow: resolvedDeltaLow,
    deltaHigh: resolvedDeltaHigh,
    stopPrice: clampedStop,
    ...(safeSide === 'buy' ? { floorPrice: ladderBound } : { ceilingPrice: ladderBound }),
    targetPrice,
    displayTarget: targetPrice,
    recoveryQuantile: horizon.recoveryFraction,
    ratchetTrigger:
      safeSide === 'buy'
        ? close + horizon.recoveryFraction * (targetPrice - close)
        : close - horizon.recoveryFraction * (close - targetPrice),
    ratchetLockFraction,
    trailMode: 'ratchet-profit',
    horizonSessions: horizon.horizonBars,
    horizonBars: horizon.horizonBars,
    halfLifeBars: hl,
    kappaP: effKappaP,
    muA: Number.isFinite(muA) ? muA : 0,
    annualVol: effSigmaAnnual,
    sigmaYzBar: positive(sigmaYzBar) ?? effSigmaAnnual / Math.sqrt(resolvedBars),
    barsPerYear: resolvedBars,
    fundingRate,
    rho: Number.isFinite(rho) ? rho : null,
    feeBarrier: barrier,
    rungs,
    ladderOptimization: opt,
    roundtripFeeRate: feeRate,
    maxRiskDistance,
    ...(resonance ? { resonance, hasResonance: Boolean(resonance.hasResonance) } : {}),
  }
}

export function detectIntradayPinSniperSignalAt({
  index,
  rows,
  states,
  microPath = null,
  barsPerYear,
  feeRate = 0.001,
  fundingRate = 0,
  resonanceContext = null,
} = {}) {
  const row = rows?.[index]
  const prevRow = rows?.[index - 1]
  const market = states?.[index]
  const micro = microPath?.[index]
  if (!row || !prevRow || !market || !micro || !positive(row.close) || !positive(barsPerYear)) return null
  if (index < Math.max(12, market.windowSpec?.cost ?? 12)) return null

  const mrStart = Math.max(0, index - INTRADAY_MR_LOOKBACK_BARS)
  const priceSeries = []
  const anchorSeries = []
  for (let k = mrStart; k <= index; k += 1) {
    priceSeries.push(rows[k]?.close)
    anchorSeries.push(states[k]?.costAnchor)
  }
  const mr = decomposeAnchoredMeanReversion({ priceSeries, anchorSeries })
  if (
    mr.anchorCollapseDetected ||
    !mr.valid ||
    !(mr.rhoPAdj > 0.1 && mr.rhoPAdj < 0.975) ||
    !positive(mr.halfLifeBars)
  ) {
    return null
  }

  const iv =
    positive(micro.deseasonalizedVolatility) ??
    positive(market.yangZhangAnnualVol) ??
    positive(market.annualVol) ??
    (positive(micro.deseasonalizedAtrPct) ? micro.deseasonalizedAtrPct * Math.sqrt(barsPerYear) : null)
  if (!iv) return null

  const range = Math.max(row.high - row.low, 1e-9)
  const atrPct = micro.deseasonalizedAtrPct || market.atrPercent || 0.006
  const sigmaBar = positive(market.yangZhangSigmaBar) ?? atrPct
  const maxRiskDistance = Math.min(Math.max(2.4 * atrPct, 0.014), 0.08)
  const horizonRecent = Math.max(4, market.windowSpec?.recent ?? 5)

  // 1. Long panic-dip pin
  const lowerWick = Math.min(row.open, row.close) - row.low
  const bullishReversal = row.close > row.open && row.close > prevRow.close && row.close >= row.low + 0.42 * range
  const hammerReversal = lowerWick >= 0.36 * range && row.close >= row.low + 0.42 * range
  const longVwap = Math.max(
    positive(micro.utc24hVwap) ?? 0,
    positive(micro.funding8hVwap) ?? 0,
    positive(market.costAnchor) ?? 0,
  )
  if (micro.allowLongDip && !micro.isWaterfall && (bullishReversal || hammerReversal) && longVwap > row.close) {
    const deltaBands = getDeltaBands({
      entryPrice: longVwap,
      horizonBars: horizonRecent,
      iv,
      deltaSlope: 0.5,
      barsPerYear,
    })
    const pinLow = Math.min(row.low, prevRow.low)
    const bandLow = Math.max(positive(deltaBands?.long?.low) ?? 0, positive(market.costLow) ?? 0)
    if (bandLow > 0 && pinLow <= bandLow) {
      const bufferedStop = pinLow * Math.exp(-0.25 * sigmaBar)
      const floorPrice = bufferedStop * Math.pow(row.close / bufferedStop, 0.45)
      const resonance = resolveSignalResonance({
        resonanceContext,
        currentPrice: row.close,
        deltaLow: deltaBands?.long?.low ?? bandLow,
        deltaHigh: deltaBands?.long?.high ?? market.costHigh,
        barVol: deltaBands?.barVol ?? sigmaBar,
        atrPercent: atrPct,
        rows: rows.slice(0, index + 1),
        asOfTime: row.date,
      })
      const plan = buildPinSniperTradePlan({
        side: 'buy',
        signalClose: row.close,
        sessionVwap: longVwap,
        deltaLow: bandLow,
        low: pinLow,
        floorPrice,
        halfLifeBars: mr.halfLifeBars,
        rho: mr.rhoPAdj,
        maxRho: 0.975,
        recoveryQuantile: 0.78,
        kappaP: mr.kappaPAdj,
        muA: mr.muA,
        stopPrice: bufferedStop,
        maxRiskDistance,
        feeRate,
        fundingRate,
        annualVol: iv,
        sigmaYzBar: market.yangZhangSigmaBar,
        barsPerYear,
        resonance,
      })
      if (plan.eligible) return { ...plan, signalIndex: index, signalDate: row.date, atr: atrPct }
    }
  }

  // 2. Short euphoric-top pin (exact mirror symmetry)
  const upperWick = row.high - Math.max(row.open, row.close)
  const bearishReversal = row.close < row.open && row.close < prevRow.close && row.close <= row.high - 0.42 * range
  const starReversal = upperWick >= 0.36 * range && row.close <= row.high - 0.42 * range
  const vwapCandidates = [
    positive(micro.utc24hVwap),
    positive(micro.funding8hVwap),
    positive(market.costAnchor),
  ].filter(Boolean)
  const shortVwap = vwapCandidates.length ? Math.min(...vwapCandidates) : 0
  if (
    micro.allowShortFade !== false &&
    !micro.isUnidirectionalBull &&
    (bearishReversal || starReversal) &&
    shortVwap > 0 &&
    shortVwap < row.close
  ) {
    const deltaBands = getDeltaBands({
      entryPrice: shortVwap,
      horizonBars: horizonRecent,
      iv,
      deltaSlope: 0.5,
      barsPerYear,
    })
    const pinHigh = Math.max(row.high, prevRow.high)
    const bandHighCandidates = [positive(deltaBands?.short?.high), positive(market.costHigh)].filter(Boolean)
    const bandHigh = bandHighCandidates.length ? Math.min(...bandHighCandidates) : 0
    if (bandHigh > 0 && pinHigh >= bandHigh) {
      const bufferedStop = pinHigh * Math.exp(0.25 * sigmaBar)
      const ceilingPrice = bufferedStop * Math.pow(row.close / bufferedStop, 0.45)
      const resonance = resolveSignalResonance({
        resonanceContext,
        currentPrice: row.close,
        deltaLow: deltaBands?.short?.low ?? market.costLow,
        deltaHigh: deltaBands?.short?.high ?? bandHigh,
        barVol: deltaBands?.barVol ?? sigmaBar,
        atrPercent: atrPct,
        rows: rows.slice(0, index + 1),
        asOfTime: row.date,
      })
      const plan = buildPinSniperTradePlan({
        side: 'sell',
        signalClose: row.close,
        sessionVwap: shortVwap,
        deltaHigh: bandHigh,
        high: pinHigh,
        ceilingPrice,
        halfLifeBars: mr.halfLifeBars,
        rho: mr.rhoPAdj,
        maxRho: 0.975,
        recoveryQuantile: 0.78,
        kappaP: mr.kappaPAdj,
        muA: mr.muA,
        stopPrice: bufferedStop,
        maxRiskDistance,
        feeRate,
        fundingRate,
        annualVol: iv,
        sigmaYzBar: market.yangZhangSigmaBar,
        barsPerYear,
        resonance,
      })
      if (plan.eligible) return { ...plan, signalIndex: index, signalDate: row.date, atr: atrPct }
    }
  }

  return null
}
