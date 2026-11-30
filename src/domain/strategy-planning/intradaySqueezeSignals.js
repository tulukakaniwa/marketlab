import { invertDeltaBand } from '../formulas/deltaBandOperators.js'
import { clampStopPrice, evaluateFeeBarrier } from './makerLadderExecution.js'

const DEFAULT_BREAKOUT_LOCK_FRACTION = 0.15
const DEFAULT_SQUEEZE_QUANTILE_CAP = 0.25
const DEFAULT_MIN_SLOT_VOL_RATIO = 1.6
const DEFAULT_SETTLEMENT_WINDOW_MIN = 30

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Strategy 2 (session-squeeze-breakout) bidirectional plan builder:
 * Supports both upward squeeze breakouts ('buy', uncapped-cost-low-close)
 * and downward waterfall breakdowns ('sell', uncapped-cost-high-close).
 */
export function buildSqueezeBreakoutPlan({
  side = 'buy',
  signalClose,
  costLow = null,
  costHigh = null,
  signalLow = null,
  signalHigh = null,
  stopPrice = null,
  deltaUpper = null,
  deltaLower = null,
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
  sigmaYzBar = 0,
} = {}) {
  const safeSide = side === 'sell' ? 'sell' : 'buy'
  const close = positive(signalClose)
  if (!close) return { eligible: false, reason: 'invalid-breakout-prices' }

  const lowBand = positive(costLow)
  const highBand = positive(costHigh)
  if (safeSide === 'buy' && (!lowBand || lowBand >= close))
    return { eligible: false, reason: 'invalid-breakout-prices' }
  if (safeSide === 'sell' && (!highBand || highBand <= close))
    return { eligible: false, reason: 'invalid-breakout-prices' }

  if (!Number.isFinite(slotImpliedVolQuantile) || slotImpliedVolQuantile > maxImpliedVolQuantile) {
    return { eligible: false, reason: 'not-in-vol-squeeze' }
  }
  if (!Number.isFinite(slotVolumeRatio) || slotVolumeRatio < minSlotVolumeRatio) {
    return { eligible: false, reason: 'insufficient-slot-volume' }
  }
  if (Number.isFinite(anchorConvergence) && Number.isFinite(maxConvergence) && anchorConvergence > maxConvergence) {
    return { eligible: false, reason: 'anchors-diverged' }
  }

  const candidateStop =
    positive(stopPrice) ??
    (safeSide === 'buy'
      ? Math.min(positive(signalLow) ?? lowBand, lowBand)
      : Math.max(positive(signalHigh) ?? highBand, highBand))
  const clampedStop = clampStopPrice({ side: safeSide, entryPrice: close, candidateStop, maxRiskDistance })
  const validStop = safeSide === 'buy' ? clampedStop && clampedStop < close : clampedStop && clampedStop > close
  if (!validStop) return { eligible: false, reason: 'invalid-stop-price' }

  const risk = safeSide === 'buy' ? close - clampedStop : clampedStop - close
  const expectedTarget =
    safeSide === 'buy'
      ? (positive(deltaUpper) ?? positive(displayTarget) ?? close + 2.5 * risk)
      : (positive(deltaLower) ?? positive(displayTarget) ?? Math.max(close * 0.01, close - 2.5 * risk))
  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: close,
    targetPrice: expectedTarget,
    stopPrice: clampedStop,
    side: safeSide,
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return { eligible: false, reason: 'fee-or-rr-barrier', feeBarrier: barrier }

  return {
    eligible: true,
    leg: 'session-squeeze-breakout',
    legLabel: safeSide === 'buy' ? '压缩突破' : '压缩破位',
    side: safeSide,
    signalClose: close,
    ...(lowBand ? { costLow: lowBand } : {}),
    ...(highBand ? { costHigh: highBand } : {}),
    stopPrice: clampedStop,
    targetPrice: null,
    displayTarget: expectedTarget,
    trailMode: safeSide === 'buy' ? 'uncapped-cost-low-close' : 'uncapped-cost-high-close',
    ratchetTrigger: safeSide === 'buy' ? close + 2.5 * risk : Math.max(close * 0.01, close - 2.5 * risk),
    ratchetLockFraction: DEFAULT_BREAKOUT_LOCK_FRACTION,
    horizonSessions: Math.max(8, Math.ceil(Number(horizonSessions) || 24)),
    slotImpliedVolQuantile,
    slotVolumeRatio,
    feeBarrier: barrier,
    roundtripFeeRate: feeRate,
    maxRiskDistance,
    sigmaYzBar: Number.isFinite(sigmaYzBar) && sigmaYzBar > 0 ? sigmaYzBar : 0,
  }
}

/**
 * Bidirectional pre-settlement momentum decay exit ahead of an 8h funding settlement.
 */
export function shouldExitPreSettlementDecay({
  side = 'buy',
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
  if (side === 'sell') {
    const notEscaped =
      entry - close <= escapeBand &&
      (anchor === null || Math.abs(close - anchor) <= escapeBand || close >= entry - escapeBand)
    return notEscaped && (!Number.isFinite(momentum) || momentum >= 0)
  }
  const notEscaped =
    close - entry <= escapeBand &&
    (anchor === null || Math.abs(close - anchor) <= escapeBand || close <= entry + escapeBand)
  return notEscaped && (!Number.isFinite(momentum) || momentum <= 0)
}

/**
 * Prefix-causal empirical quantile path of invertDeltaBand implied volatility per UTC time slot.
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
  if (index < Math.max(12, market.windowSpec?.cost ?? 12)) return null
  if (
    !positive(market.costLow) ||
    !positive(market.costHigh) ||
    !positive(prevMarket.costHigh) ||
    !positive(prevMarket.costLow)
  ) {
    return null
  }

  const lookback = Math.min(10, Math.max(4, index - 1))
  let priorMaxClose = -Infinity
  let priorMinClose = Infinity
  for (let k = Math.max(0, index - lookback); k < index; k += 1) {
    const c = positive(rows[k]?.close)
    if (c) {
      priorMaxClose = Math.max(priorMaxClose, c)
      priorMinClose = Math.min(priorMinClose, c)
    }
  }

  const range = Math.max(row.high - row.low, 0)
  const freshUpBreak =
    !micro.isWaterfall &&
    row.close > priorMaxClose &&
    prevRow.close <= prevMarket.costHigh &&
    row.close > market.costHigh &&
    row.close > row.open &&
    row.close >= row.low + 0.5 * range
  const freshDownBreak =
    !micro.isUnidirectionalBull &&
    row.close < priorMinClose &&
    prevRow.close >= prevMarket.costLow &&
    row.close < market.costLow &&
    row.close < row.open &&
    row.close <= row.high - 0.5 * range
  if (!freshUpBreak && !freshDownBreak) return null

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
  const sigmaYzBar = positive(market.yangZhangSigmaBar) ?? 0
  const horizonSessions = Math.max(12, (market.windowSpec?.cost ?? 12) * 2)

  if (freshUpBreak) {
    const plan = buildSqueezeBreakoutPlan({
      side: 'buy',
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
      horizonSessions,
      sigmaYzBar,
    })
    if (plan.eligible) return { ...plan, signalIndex: index, signalDate: row.date, atr: atrPct }
  }

  if (freshDownBreak) {
    const plan = buildSqueezeBreakoutPlan({
      side: 'sell',
      signalClose: row.close,
      costHigh: market.costHigh,
      signalHigh: Math.max(row.high, prevRow.high),
      deltaLower: positive(formulaPath?.[index]?.deltaLower),
      slotImpliedVolQuantile: quantiles[index - 1],
      slotVolumeRatio: micro.slotVolumeRatio,
      anchorConvergence,
      maxConvergence,
      maxRiskDistance,
      feeRate,
      horizonSessions,
      sigmaYzBar,
    })
    if (plan.eligible) return { ...plan, signalIndex: index, signalDate: row.date, atr: atrPct }
  }

  return null
}
