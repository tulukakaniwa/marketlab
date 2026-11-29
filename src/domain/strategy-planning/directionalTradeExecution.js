import { DEFAULT_MAKER_RISK_BUDGET, clampStopPrice, computeConstantRiskWeight } from './makerLadderRules.js'

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function finite(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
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
    ratchetTrigger: rebasedRatchet,
    displayTarget: rebasedDisplayTarget ?? null,
    positionWeight,
    breakevenLocked: false,
    feeDrag: roundtripFee,
  }
}

/**
 * Bidirectional exit evaluator with strict worst-case same-bar ordering:
 * 1. Open gap-through stop BEFORE open gap-through target
 * 2. Intrabar stop-touch BEFORE target-touch
 * 3. Uncapped cost-band trailing stop (costLow for long, costHigh for short)
 * 4. Ratchet profit lock (Math.max for long, Math.min for short)
 * 5. Horizon expiry
 */
export function checkDirectionalExit(trade, row, market, index) {
  const heldSessions = index - trade.entryIndex + 1
  const isSell = trade.side === 'sell'
  const hasOpen = finite(row?.open)
  const target = positive(trade.targetPrice)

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
    if (
      trade.trailMode === 'uncapped-cost-high-close' &&
      index > trade.entryIndex &&
      positive(market?.costHigh) &&
      row.close > market.costHigh
    ) {
      return {
        exitIndex: index,
        exitDate: row.date,
        exitPrice: row.close,
        reason: row.close < trade.entryPrice * (1 - trade.feeDrag) ? '趋势止盈' : '破轨离场',
        heldSessions,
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
    const trendRunning =
      trade.trailMode === 'uncapped-cost-high-close' &&
      positive(market?.costHigh) &&
      row.close <= market.costHigh &&
      row.close < trade.entryPrice * (1 - trade.feeDrag)
    if (heldSessions >= trade.horizonSessions && !trendRunning) {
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
  if (
    trade.trailMode === 'uncapped-cost-low-close' &&
    index > trade.entryIndex &&
    positive(market?.costLow) &&
    row.close < market.costLow
  ) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: row.close,
      reason: row.close > trade.entryPrice * (1 + trade.feeDrag) ? '趋势止盈' : '破轨离场',
      heldSessions,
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
  const trendRunning =
    trade.trailMode === 'uncapped-cost-low-close' &&
    positive(market?.costLow) &&
    row.close >= market.costLow &&
    row.close > trade.entryPrice * (1 + trade.feeDrag)
  if (heldSessions >= trade.horizonSessions && !trendRunning) {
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
