import { DEFAULT_MAKER_RISK_BUDGET, clampStopPrice, computeConstantRiskWeight } from './makerLadderRules.js'

const CHANDELIER_SIGMA_MULT = 3.2
const CHANDELIER_ARM_R_MULT = 1.15
const COST_BAND_EXIT_R_MULT = 2.2
const COST_BAND_BUFFER_SIGMA = 0.3

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function finite(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
}

function resolveTrailSigmaBar(trade, market) {
  const bandLogHalf =
    positive(market?.costHigh) && positive(market?.costLow) && market.costHigh > market.costLow
      ? 0.5 * Math.log(market.costHigh / market.costLow)
      : 0
  return Math.max(
    positive(market?.yangZhangSigmaBar) ?? 0,
    positive(trade?.sigmaYzBar) ?? 0,
    positive(trade?.atr) ?? 0,
    bandLogHalf * 0.65,
    0.005,
  )
}

function isTrendExtended(trade, markClose) {
  const entry = positive(trade?.entryPrice)
  const initStop = positive(trade?.initialStop) ?? positive(trade?.stopPrice)
  if (!entry || !initStop) return false
  const r0 = Math.max(Math.abs(Math.log(entry / initStop)), 0.004)
  if (trade.side === 'sell') {
    const trough = Math.min(positive(trade.troughClose) ?? entry, positive(markClose) ?? entry)
    return Math.log(entry / trough) >= COST_BAND_EXIT_R_MULT * r0
  }
  const peak = Math.max(positive(trade.peakClose) ?? entry, positive(markClose) ?? entry)
  return Math.log(peak / entry) >= COST_BAND_EXIT_R_MULT * r0
}

/**
 * Unified chart & HUD live stop readout aligned with `checkDirectionalExit` trailing rules.
 */
export function resolveLiveTrailingStop(trade, market) {
  if (!trade) return null
  const sigma = resolveTrailSigmaBar(trade, market)
  if (trade.trailMode === 'uncapped-cost-low-close' && positive(market?.costLow) && isTrendExtended(trade, null)) {
    return Math.max(trade.stopPrice, market.costLow * Math.exp(-COST_BAND_BUFFER_SIGMA * sigma))
  }
  if (trade.trailMode === 'uncapped-cost-high-close' && positive(market?.costHigh) && isTrendExtended(trade, null)) {
    return Math.min(trade.stopPrice, market.costHigh * Math.exp(COST_BAND_BUFFER_SIGMA * sigma))
  }
  return trade.stopPrice
}

/**
 * Bidirectional breakout / trend open at bar t+1 open:
 *   - Long:  open > stopPrice, gap <= maxGapRatio, trailMode 'uncapped-cost-low-close'
 *   - Short: open < stopPrice, gap <= maxGapRatio, trailMode 'uncapped-cost-high-close'
 */
export function openTrendAtOpen(signal, row, index, feeRate, options = DEFAULT_MAKER_RISK_BUDGET) {
  const opts = typeof options === 'number' ? { riskBudget: options } : (options ?? {})
  const riskBudget = positive(opts.riskBudget) ?? DEFAULT_MAKER_RISK_BUDGET
  const maxRiskDistance = positive(opts.maxRiskDistance) ?? positive(signal?.maxRiskDistance) ?? 0.12
  const maxGapRatio = positive(opts.maxGapRatio) ?? positive(signal?.maxGapRatio)
  const sigmaYzBar = Number.isFinite(opts.sigmaYzBar) ? opts.sigmaYzBar : (positive(signal?.sigmaYzBar) ?? 0)
  const slippageRate = Number.isFinite(opts.slippageRate) ? opts.slippageRate : (positive(signal?.slippageRate) ?? 0)
  const open = positive(row?.open) ?? positive(row?.close)
  if (!open || !signal) return null

  const safeSide = signal.side === 'sell' ? 'sell' : 'buy'
  if (safeSide === 'buy') {
    if (open <= signal.stopPrice) return null
    if (maxGapRatio && positive(signal.signalClose) && (open - signal.signalClose) / signal.signalClose > maxGapRatio) {
      return null
    }
  } else {
    if (open >= signal.stopPrice) return null
    if (maxGapRatio && positive(signal.signalClose) && (signal.signalClose - open) / signal.signalClose > maxGapRatio) {
      return null
    }
  }

  const rebasedStop = clampStopPrice({
    side: safeSide,
    entryPrice: open,
    candidateStop: signal.stopPrice,
    maxRiskDistance,
  })
  const validStop = safeSide === 'buy' ? rebasedStop && rebasedStop < open : rebasedStop && rebasedStop > open
  if (!validStop) return null

  const positionWeight = computeConstantRiskWeight({
    riskBudget,
    entryPrice: open,
    stopPrice: rebasedStop,
    sigmaYzBar,
    slippageRate,
  })
  if (!(positionWeight > 0)) return null

  const roundtripFee = Number.isFinite(feeRate) && feeRate >= 0 ? feeRate : 0
  const risk = safeSide === 'buy' ? open - rebasedStop : rebasedStop - open
  const isUncapped =
    safeSide === 'buy'
      ? signal.trailMode === 'uncapped-cost-low-close'
      : signal.trailMode === 'uncapped-cost-high-close'
  const rebasedRatchet =
    isUncapped && positive(signal.ratchetTrigger)
      ? safeSide === 'buy'
        ? open + 2.5 * risk
        : Math.max(open * 0.01, open - 2.5 * risk)
      : (signal.ratchetTrigger ?? null)
  const rebasedDisplayTarget = positive(signal.displayTarget)
    ? isUncapped
      ? safeSide === 'buy'
        ? Math.max(signal.displayTarget, open + 2.5 * risk)
        : Math.min(signal.displayTarget, Math.max(open * 0.01, open - 2.5 * risk))
      : signal.displayTarget
    : positive(signal.targetPrice)

  return {
    ...signal,
    side: safeSide,
    entryIndex: index,
    entryDate: row.date,
    entryPrice: open,
    stopPrice: rebasedStop,
    initialStop: rebasedStop,
    peakClose: open,
    troughClose: open,
    ratchetTrigger: rebasedRatchet,
    displayTarget: rebasedDisplayTarget ?? null,
    positionWeight,
    breakevenLocked: false,
    feeDrag: roundtripFee,
  }
}

/**
 * Bidirectional exit evaluator with strict worst-case same-bar ordering & log-symmetric Chandelier trailing:
 * 1. Open gap-through stop BEFORE open gap-through target (checked against prior-bar stopPrice)
 * 2. Intrabar stop-touch BEFORE target-touch
 * 3. Extended-trend buffered cost-band close exit (prevents early 2-bar shakeouts while locking wave profits)
 * 4. Monotonic Chandelier peak/trough ratchet + breakeven lock for subsequent bars
 * 5. Stagnant horizon expiry (never cuts an uncapped profitable trend still holding above trailing stop)
 */
export function checkDirectionalExit(trade, row, market, index) {
  const heldSessions = index - trade.entryIndex + 1
  const isSell = trade.side === 'sell'
  const hasOpen = finite(row?.open)
  const target = positive(trade.targetPrice)
  const sigmaTrail = resolveTrailSigmaBar(trade, market)
  const initStop = positive(trade.initialStop) ?? trade.stopPrice
  const r0Log = Math.max(Math.abs(Math.log(trade.entryPrice / initStop)), 0.004)

  if (isSell) {
    const stopHit = finite(row?.high) && row.high >= trade.stopPrice
    const gapThroughStop = stopHit && hasOpen && row.open >= trade.stopPrice
    if (gapThroughStop) {
      return {
        exitIndex: index,
        exitDate: row.date,
        exitPrice: Number(row.open),
        reason: trade.breakevenLocked ? '锁利平空' : '止损离场',
        heldSessions,
      }
    }
    if (stopHit) {
      return {
        exitIndex: index,
        exitDate: row.date,
        exitPrice: hasOpen ? Math.max(Number(row.open), trade.stopPrice) : trade.stopPrice,
        reason: trade.breakevenLocked ? '锁利平空' : '止损离场',
        heldSessions,
      }
    }
    if (target && finite(row?.low) && row.low <= target) {
      return {
        exitIndex: index,
        exitDate: row.date,
        exitPrice: hasOpen ? Math.min(Number(row.open), target) : target,
        reason: '目标止盈',
        heldSessions,
      }
    }

    if (positive(row?.close)) {
      trade.troughClose = Math.min(positive(trade.troughClose) ?? trade.entryPrice, row.close)
    }
    const extended = isTrendExtended(trade, row?.close)
    if (
      trade.trailMode === 'uncapped-cost-high-close' &&
      index > trade.entryIndex &&
      extended &&
      positive(market?.costHigh) &&
      row.close > market.costHigh * Math.exp(COST_BAND_BUFFER_SIGMA * sigmaTrail)
    ) {
      return {
        exitIndex: index,
        exitDate: row.date,
        exitPrice: row.close,
        reason: row.close < trade.entryPrice * (1 - trade.feeDrag) ? '趋势止盈' : '破轨离场',
        heldSessions,
      }
    }

    // Update monotonic trailing stops for subsequent bars (strictly causal: uses row[index] for index+1)
    if (trade.trailMode === 'uncapped-cost-high-close' && positive(trade.troughClose)) {
      const mfeLog = Math.log(trade.entryPrice / trade.troughClose)
      if (mfeLog >= CHANDELIER_ARM_R_MULT * r0Log) {
        const chandelierStop = trade.troughClose * Math.exp(CHANDELIER_SIGMA_MULT * sigmaTrail)
        if (row.close < chandelierStop && chandelierStop < trade.stopPrice) {
          trade.stopPrice = chandelierStop
          if (chandelierStop <= trade.entryPrice * (1 - trade.feeDrag)) trade.breakevenLocked = true
        }
      }
    }
    if (
      !trade.breakevenLocked &&
      positive(trade.ratchetTrigger) &&
      finite(row?.low) &&
      row.low <= trade.ratchetTrigger
    ) {
      const lockFrac = Number.isFinite(trade.ratchetLockFraction) ? Math.max(0, trade.ratchetLockFraction) : 0
      const lockedStop = trade.entryPrice * (1 - trade.feeDrag) - Math.max(trade.entryPrice - row.low, 0) * lockFrac
      if (row.close < lockedStop) {
        trade.stopPrice = Math.min(trade.stopPrice, lockedStop)
        trade.breakevenLocked = true
      }
    }

    const trendInProfit =
      trade.trailMode === 'uncapped-cost-high-close' && row.close < trade.entryPrice * (1 - trade.feeDrag)
    if (heldSessions >= trade.horizonSessions && !trendInProfit) {
      return { exitIndex: index, exitDate: row.date, exitPrice: row.close, reason: '周期到期', heldSessions }
    }
    return null
  }

  const stopHit = finite(row?.low) && row.low <= trade.stopPrice
  const gapThroughStop = stopHit && hasOpen && row.open <= trade.stopPrice
  if (gapThroughStop) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: Number(row.open),
      reason: trade.breakevenLocked ? '锁利离场' : '止损离场',
      heldSessions,
    }
  }
  if (stopHit) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: hasOpen ? Math.min(Number(row.open), trade.stopPrice) : trade.stopPrice,
      reason: trade.breakevenLocked ? '锁利离场' : '止损离场',
      heldSessions,
    }
  }
  if (target && finite(row?.high) && row.high >= target) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: hasOpen ? Math.max(Number(row.open), target) : target,
      reason: '目标止盈',
      heldSessions,
    }
  }

  if (positive(row?.close)) {
    trade.peakClose = Math.max(positive(trade.peakClose) ?? trade.entryPrice, row.close)
  }
  const extended = isTrendExtended(trade, row?.close)
  if (
    trade.trailMode === 'uncapped-cost-low-close' &&
    index > trade.entryIndex &&
    extended &&
    positive(market?.costLow) &&
    row.close < market.costLow * Math.exp(-COST_BAND_BUFFER_SIGMA * sigmaTrail)
  ) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: row.close,
      reason: row.close > trade.entryPrice * (1 + trade.feeDrag) ? '趋势止盈' : '破轨离场',
      heldSessions,
    }
  }

  if (trade.trailMode === 'uncapped-cost-low-close' && positive(trade.peakClose)) {
    const mfeLog = Math.log(trade.peakClose / trade.entryPrice)
    if (mfeLog >= CHANDELIER_ARM_R_MULT * r0Log) {
      const chandelierStop = trade.peakClose * Math.exp(-CHANDELIER_SIGMA_MULT * sigmaTrail)
      if (row.close > chandelierStop && chandelierStop > trade.stopPrice) {
        trade.stopPrice = chandelierStop
        if (chandelierStop >= trade.entryPrice * (1 + trade.feeDrag)) trade.breakevenLocked = true
      }
    }
  }
  if (
    !trade.breakevenLocked &&
    positive(trade.ratchetTrigger) &&
    finite(row?.high) &&
    row.high >= trade.ratchetTrigger
  ) {
    const lockFrac = Number.isFinite(trade.ratchetLockFraction) ? Math.max(0, trade.ratchetLockFraction) : 0
    const lockedStop = trade.entryPrice * (1 + trade.feeDrag) + Math.max(row.high - trade.entryPrice, 0) * lockFrac
    if (row.close > lockedStop) {
      trade.stopPrice = Math.max(trade.stopPrice, lockedStop)
      trade.breakevenLocked = true
    }
  }

  const trendInProfit =
    trade.trailMode === 'uncapped-cost-low-close' && row.close > trade.entryPrice * (1 + trade.feeDrag)
  if (heldSessions >= trade.horizonSessions && !trendInProfit) {
    return { exitIndex: index, exitDate: row.date, exitPrice: row.close, reason: '周期到期', heldSessions }
  }
  return null
}

export function finalizeDirectionalTrade(trade, exit) {
  const side = trade.side === 'sell' ? 'sell' : 'buy'
  const rawGross =
    side === 'sell' ? (trade.entryPrice - exit.exitPrice) / trade.entryPrice : exit.exitPrice / trade.entryPrice - 1
  const weight = trade.positionWeight ?? 1
  const uncapped = trade.trailMode === 'uncapped-cost-low-close' || trade.trailMode === 'uncapped-cost-high-close'
  return {
    leg: trade.leg,
    legLabel: trade.legLabel,
    side,
    signalDate: trade.signalDate,
    entryDate: trade.entryDate,
    entryPrice: trade.entryPrice,
    exitDate: exit.exitDate,
    exitPrice: exit.exitPrice,
    stopPrice: trade.stopPrice,
    ...(positive(trade.initialStop) ? { initialStop: trade.initialStop } : {}),
    targetPrice: uncapped ? null : (trade.targetPrice ?? trade.displayTarget ?? null),
    ...(positive(trade.displayTarget) ? { displayTarget: trade.displayTarget } : {}),
    positionWeight: weight,
    heldSessions: exit.heldSessions,
    reason: exit.reason,
    rawNetReturn: rawGross - trade.feeDrag,
    grossReturn: rawGross * weight,
    netReturn: (rawGross - trade.feeDrag) * weight,
    ...(trade.resonance ? { resonance: trade.resonance } : {}),
  }
}

export const checkSpotExit = checkDirectionalExit
export const finalizeSpotTrade = finalizeDirectionalTrade
