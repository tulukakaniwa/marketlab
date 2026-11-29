import { meanReversionHalfLife } from '../formulas/core.js'
import { invertDeltaBand } from '../formulas/deltaBandOperators.js'
import { getDeltaBands } from '../formulas/options.js'
import { deriveFiniteQuantileHorizon } from '../formulas/recoveryHorizonAudit.js'
import { resolveSignalResonance } from './intradayResonance.js'
import { clampStopPrice, deriveSqrtPriceLadderRungs, evaluateFeeBarrier } from './makerLadderExecution.js'

const DEFAULT_PIN_RECOVERY_QUANTILE = 0.68
const DEFAULT_PIN_LOCK_FRACTION = 0.38
const DEFAULT_BREAKOUT_LOCK_FRACTION = 0.15
const DEFAULT_SQUEEZE_QUANTILE_CAP = 0.25
const DEFAULT_MIN_SLOT_VOL_RATIO = 1.6
const DEFAULT_SETTLEMENT_WINDOW_MIN = 30

/**
 * Strategy 1 (intraday-pin-sniper) plan builder:
 * Enforces 0.15 < rho < 0.92, GetDelta.low pierce, Theorem 1 finite recovery quantile (q ≈ 0.68),
 * 6*f_roundtrip & R/R >= 1.6 fee barrier, Math.max directional stop clamp, and sqrt(P) Maker ladder.
 */
export function buildPinSniperTradePlan({
  signalClose,
  sessionVwap = null,
  anchorPrice = null,
  deltaLow = null,
  low = null,
  floorPrice = null,
  halfLifeBars = null,
  halfLifeSessions = null,
  rho = null,
  stopPrice = null,
  maxRiskDistance = 0.12,
  recoveryQuantile = DEFAULT_PIN_RECOVERY_QUANTILE,
  ratchetLockFraction = DEFAULT_PIN_LOCK_FRACTION,
  feeRate = 0.001,
  annualVol = null,
  barsPerYear = null,
  resonance = null,
} = {}) {
  const close = positive(signalClose)
  const resolvedAnchor = positive(sessionVwap) ?? positive(anchorPrice)
  if (!close || !resolvedAnchor || resolvedAnchor <= close) {
    return { eligible: false, reason: 'no-discount-to-session-vwap' }
  }
  if (rho !== null && rho !== undefined && (!Number.isFinite(rho) || rho <= 0.15 || rho >= 0.92)) {
    return { eligible: false, reason: 'rho-outside-monotonic-band' }
  }
  const resolvedDeltaLow = positive(deltaLow)
  const sweepLow = positive(low) !== null ? Math.min(close, positive(low)) : close
  if (resolvedDeltaLow !== null && sweepLow > resolvedDeltaLow) {
    return { eligible: false, reason: 'not-pierced-delta-low' }
  }
  const hl = positive(halfLifeBars) ?? positive(halfLifeSessions)
  if (!hl) return { eligible: false, reason: 'missing-half-life' }

  const horizon = deriveFiniteQuantileHorizon({
    entryPrice: close,
    anchorPrice: resolvedAnchor,
    recoveryFraction: recoveryQuantile,
    halfLifeBars: hl,
    side: 'long',
    annualVol,
    barsPerYear,
    minQuantile: 0.01,
    maxQuantile: 0.99,
  })
  if (!horizon?.eligible) return { eligible: false, reason: horizon?.reason ?? 'horizon-ineligible' }

  const clampedStop = clampStopPrice({
    side: 'buy',
    entryPrice: close,
    candidateStop: positive(stopPrice) ?? positive(low),
    maxRiskDistance,
  })
  if (!clampedStop || !(clampedStop < close)) return { eligible: false, reason: 'invalid-stop-price' }

  const defaultFloor =
    positive(low) !== null && positive(low) < close
      ? Math.max(clampedStop * (1 + 1e-6), low)
      : 0.5 * (close + clampedStop)
  const ladderFloor = Math.max(
    clampedStop * (1 + 1e-6),
    Math.min(close * (1 - 1e-6), positive(floorPrice) ?? defaultFloor),
  )
  const rungs = deriveSqrtPriceLadderRungs({ signalClose: close, floorPrice: ladderFloor, side: 'buy' })
  if (!rungs.length) return { eligible: false, reason: 'invalid-ladder-bounds' }

  const weightedLimitEntry = rungs.reduce((sum, rung) => sum + rung.limitPrice * rung.weight, 0)
  const targetPrice = horizon.targetPrice
  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: weightedLimitEntry,
    targetPrice,
    stopPrice: clampedStop,
    side: 'buy',
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return { eligible: false, reason: 'fee-or-rr-barrier', feeBarrier: barrier }

  return {
    eligible: true,
    leg: 'intraday-pin-sniper',
    legLabel: '插针狙击',
    side: 'buy',
    signalClose: close,
    anchorPrice: resolvedAnchor,
    deltaLow: resolvedDeltaLow,
    stopPrice: clampedStop,
    floorPrice: ladderFloor,
    targetPrice,
    displayTarget: targetPrice,
    recoveryQuantile: horizon.recoveryFraction,
    ratchetTrigger: close + horizon.recoveryFraction * (targetPrice - close),
    ratchetLockFraction,
    trailMode: 'ratchet-profit',
    horizonSessions: horizon.horizonBars,
    horizonBars: horizon.horizonBars,
    rho: Number.isFinite(rho) ? rho : null,
    feeBarrier: barrier,
    rungs,
    roundtripFeeRate: feeRate,
    maxRiskDistance,
    ...(resonance ? { resonance, hasResonance: Boolean(resonance.hasResonance) } : {}),
  }
}

/**
 * Strategy 2 (session-squeeze-breakout) plan builder:
 * Requires same-slot impliedVol quantile <= 25%, slotVolumeRatio >= 1.6, 6*f & R/R >= 1.6,
 * and configures uncapped right-tail exit (targetPrice: null, trailMode: 'uncapped-cost-low-close')
 * with > 2.5R breakeven ratchet floor.
 */
export function buildSqueezeBreakoutPlan({
  signalClose,
  costLow,
  signalLow = null,
  stopPrice = null,
  deltaUpper = null,
  displayTarget = null,
  slotImpliedVolQuantile,
  slotVolumeRatio,
  anchorConvergence = null,
  maxConvergence = null,
  maxImpliedVolQuantile = DEFAULT_SQUEEZE_QUANTILE_CAP,
  minSlotVolumeRatio = DEFAULT_MIN_SLOT_VOL_RATIO,
  maxRiskDistance = 0.12,
  feeRate = 0.001,
  horizonSessions = 24,
} = {}) {
  const close = positive(signalClose)
  const lowBand = positive(costLow)
  if (!close || !lowBand || lowBand >= close) return { eligible: false, reason: 'invalid-breakout-prices' }
  if (!Number.isFinite(slotImpliedVolQuantile) || slotImpliedVolQuantile > maxImpliedVolQuantile) {
    return { eligible: false, reason: 'not-in-vol-squeeze' }
  }
  if (!Number.isFinite(slotVolumeRatio) || slotVolumeRatio < minSlotVolumeRatio) {
    return { eligible: false, reason: 'insufficient-slot-volume' }
  }
  if (Number.isFinite(anchorConvergence) && Number.isFinite(maxConvergence) && anchorConvergence > maxConvergence) {
    return { eligible: false, reason: 'anchors-diverged' }
  }

  const clampedStop = clampStopPrice({
    side: 'buy',
    entryPrice: close,
    candidateStop: positive(stopPrice) ?? Math.min(positive(signalLow) ?? lowBand, lowBand),
    maxRiskDistance,
  })
  if (!clampedStop || !(clampedStop < close)) return { eligible: false, reason: 'invalid-stop-price' }
  const risk = close - clampedStop
  const expectedTarget = positive(deltaUpper) ?? positive(displayTarget) ?? close + 2.5 * risk
  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: close,
    targetPrice: expectedTarget,
    stopPrice: clampedStop,
    side: 'buy',
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return { eligible: false, reason: 'fee-or-rr-barrier', feeBarrier: barrier }

  return {
    eligible: true,
    leg: 'session-squeeze-breakout',
    legLabel: '压缩突破',
    side: 'buy',
    signalClose: close,
    costLow: lowBand,
    stopPrice: clampedStop,
    targetPrice: null,
    displayTarget: expectedTarget,
    trailMode: 'uncapped-cost-low-close',
    ratchetTrigger: close + 2.5 * risk,
    ratchetLockFraction: DEFAULT_BREAKOUT_LOCK_FRACTION,
    horizonSessions: Math.max(8, Math.ceil(Number(horizonSessions) || 24)),
    slotImpliedVolQuantile,
    slotVolumeRatio,
    feeBarrier: barrier,
    roundtripFeeRate: feeRate,
    maxRiskDistance,
  }
}

/**
 * Pre-settlement momentum decay exit for squeeze breakouts that fail to escape the cost zone
 * ahead of an 8h funding settlement / end-of-session boundary.
 */
export function shouldExitPreSettlementDecay({
  entryPrice,
  currentClose,
  costAnchor = null,
  atr = null,
  atrPercent = null,
  costBandHalfWidth = null,
  minutesToSettlement = null,
  maxMinutesToSettlement = DEFAULT_SETTLEMENT_WINDOW_MIN,
  momentum = 0,
} = {}) {
  const entry = positive(entryPrice)
  const close = positive(currentClose)
  if (!entry || !close || !Number.isFinite(minutesToSettlement)) return false
  if (minutesToSettlement < 0 || minutesToSettlement > maxMinutesToSettlement) return false

  const escapeBand =
    positive(atr) ??
    (positive(atrPercent)
      ? entry * atrPercent
      : positive(costBandHalfWidth)
        ? entry * costBandHalfWidth
        : entry * 0.005)
  const anchor = positive(costAnchor)
  const notEscaped =
    close - entry <= escapeBand &&
    (anchor === null || Math.abs(close - anchor) <= escapeBand || close <= entry + escapeBand)
  return notEscaped && (!Number.isFinite(momentum) || momentum <= 0)
}

/**
 * Prefix-causal empirical quantile path of invertDeltaBand implied volatility per UTC time slot.
 * At index t, quantiles[t] is strictly computed against prior observations < t (zero future leakage).
 */
export function buildCausalSlotImpliedVolQuantiles(rows, states, microPath, barsPerYear) {
  const slotHistory = new Map()
  const globalHistory = []
  const quantiles = new Array(rows.length).fill(null)

  for (let i = 0; i < rows.length; i += 1) {
    const market = states?.[i]
    const slot = microPath?.[i]?.utcSlot ?? 0
    const inv =
      market && positive(market.costLow) && positive(market.costHigh) && positive(market.costAnchor)
        ? invertDeltaBand({
            lowerPrice: market.costLow,
            upperPrice: market.costHigh,
            entryPrice: market.costAnchor,
            horizonBars: Math.max(4, market.windowSpec?.cost ?? 12),
            barsPerYear,
          })
        : null
    const iv = positive(inv?.impliedVol)
    const slotHist = slotHistory.get(slot) ?? []
    if (iv !== null) {
      const refHist = slotHist.length >= 3 ? slotHist : globalHistory.length >= 5 ? globalHistory : null
      if (refHist) {
        let below = 0
        let equal = 0
        for (const v of refHist) {
          if (v < iv) below += 1
          else if (v === iv) equal += 1
        }
        quantiles[i] = (below + 0.5 * equal) / refHist.length
      }
      slotHist.push(iv)
      slotHistory.set(slot, slotHist)
      globalHistory.push(iv)
    }
  }
  return quantiles
}

export function detectIntradayPinSniperSignalAt({
  index,
  rows,
  states,
  formulaPath = null,
  microPath = null,
  barsPerYear,
  feeRate = 0.001,
  resonanceContext = null,
} = {}) {
  const row = rows?.[index]
  const prevRow = rows?.[index - 1]
  const market = states?.[index]
  const micro = microPath?.[index]
  if (!row || !prevRow || !market || !micro || !positive(row.close) || !positive(barsPerYear)) return null
  if (index < Math.max(12, market.windowSpec?.cost ?? 12)) return null
  if (!micro.allowLongDip || micro.isWaterfall) return null

  const range = Math.max(row.high - row.low, 1e-9)
  const lowerWick = Math.min(row.open, row.close) - row.low
  const bullishReversal = row.close > row.open && row.close > prevRow.close && row.close >= row.low + 0.45 * range
  const hammerReversal = lowerWick >= 0.4 * range && row.close >= row.low + 0.45 * range
  if (!(bullishReversal || hammerReversal)) return null

  const sessionVwap = Math.max(positive(micro.utc24hVwap) ?? 0, positive(micro.funding8hVwap) ?? 0)
  if (!(sessionVwap > row.close)) return null

  const mr =
    formulaPath?.[index]?.fieldStates?.formulaHorizonSessions?.context?.meanReversion ??
    meanReversionHalfLife({ costDistanceSeries: states.slice(0, index + 1).map((s) => s?.costDistance) })
  if (!mr?.isMonotonicDecay || !(mr.arCoefficient > 0.15 && mr.arCoefficient < 0.92) || !positive(mr.halfLifeBars)) {
    return null
  }

  const iv =
    positive(micro.deseasonalizedVolatility) ??
    positive(market.annualVol) ??
    (positive(micro.deseasonalizedAtrPct) ? micro.deseasonalizedAtrPct * Math.sqrt(barsPerYear) : null)
  if (!iv) return null

  const deltaBands = getDeltaBands({
    entryPrice: sessionVwap,
    horizonBars: Math.max(4, market.windowSpec?.cost ?? 8),
    iv,
    deltaSlope: 0.5,
    barsPerYear,
  })
  if (!deltaBands?.long?.low) return null

  const pinLow = Math.min(row.low, prevRow.low)
  if (!(pinLow < deltaBands.long.low)) return null

  const resonance = resolveSignalResonance({
    resonanceContext,
    currentPrice: row.close,
    deltaLow: deltaBands.long.low,
    deltaHigh: deltaBands.long.high,
    barVol: deltaBands.barVol,
    atrPercent: micro.deseasonalizedAtrPct || market.atrPercent,
    rows: rows.slice(0, index + 1),
    asOfTime: row.date,
  })

  const atrPct = micro.deseasonalizedAtrPct || market.atrPercent || 0.006
  const maxRiskDistance = Math.min(Math.max(2.2 * atrPct, 0.012), 0.08)
  const plan = buildPinSniperTradePlan({
    signalClose: row.close,
    sessionVwap,
    deltaLow: deltaBands.long.low,
    low: pinLow,
    halfLifeBars: mr.halfLifeBars,
    rho: mr.arCoefficient,
    stopPrice: pinLow,
    maxRiskDistance,
    feeRate,
    annualVol: iv,
    barsPerYear,
    resonance,
  })
  if (!plan.eligible) return null

  return { ...plan, signalIndex: index, signalDate: row.date, atr: atrPct }
}

export function detectSqueezeBreakoutSignalAt({
  index,
  rows,
  states,
  formulaPath = null,
  microPath = null,
  slotImpliedVolQuantiles = null,
  barsPerYear,
  feeRate = 0.001,
} = {}) {
  const row = rows?.[index]
  const prevRow = rows?.[index - 1]
  const market = states?.[index]
  const prevMarket = states?.[index - 1]
  const micro = microPath?.[index]
  if (!row || !prevRow || !market || !prevMarket || !micro || !positive(row.close) || !positive(barsPerYear)) {
    return null
  }
  if (index < Math.max(12, market.windowSpec?.cost ?? 12) || micro.isWaterfall) return null
  if (!positive(market.costLow) || !positive(market.costHigh) || !positive(prevMarket.costHigh)) return null

  const freshBreakout =
    prevRow.close <= prevMarket.costHigh &&
    row.close > market.costHigh &&
    row.close > row.open &&
    row.close >= row.low + 0.5 * (row.high - row.low)
  if (!freshBreakout) return null

  const quantiles =
    Array.isArray(slotImpliedVolQuantiles) && slotImpliedVolQuantiles.length > index
      ? slotImpliedVolQuantiles
      : buildCausalSlotImpliedVolQuantiles(
          rows.slice(0, index + 1),
          states.slice(0, index + 1),
          microPath.slice(0, index + 1),
          barsPerYear,
        )
  const anchorRef = positive(micro.utc24hVwap) ?? positive(micro.macroAnchor)
  const anchorConvergence = anchorRef ? Math.abs(market.costAnchor - anchorRef) / anchorRef : 0
  const maxConvergence = Math.max(3 * (micro.costBandHalfWidth || 0.01), 0.03)
  const atrPct = micro.deseasonalizedAtrPct || market.atrPercent || 0.01
  const maxRiskDistance = Math.min(Math.max(2.5 * atrPct, 0.025), 0.12)

  const plan = buildSqueezeBreakoutPlan({
    signalClose: row.close,
    costLow: market.costLow,
    signalLow: Math.min(row.low, prevRow.low),
    deltaUpper: positive(formulaPath?.[index]?.deltaUpper),
    slotImpliedVolQuantile: quantiles[index - 1],
    slotVolumeRatio: micro.slotVolumeRatio,
    anchorConvergence,
    maxConvergence,
    maxRiskDistance,
    feeRate,
    horizonSessions: Math.max(12, (market.windowSpec?.cost ?? 12) * 2),
  })
  if (!plan.eligible) return null

  return { ...plan, signalIndex: index, signalDate: row.date, atr: atrPct }
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
