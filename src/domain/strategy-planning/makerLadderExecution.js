import { FIRST_PASSAGE_LIMITS, solveFirstPassage } from '../market-model/firstPassage.js'
import {
  DEFAULT_MAKER_RISK_BUDGET,
  FEE_BARRIER_MULTIPLIER,
  MAKER_FEE_DISCOUNT_FACTOR,
  MAKER_LADDER_WEIGHTS,
  MIN_REWARD_RISK_RATIO,
  clampStopPrice,
  computeConstantRiskWeight,
  deriveSqrtPriceLadderRungs,
  evaluateFeeBarrier,
  interpolateSqrtRungs,
} from './makerLadderRules.js'

export {
  FEE_BARRIER_MULTIPLIER,
  MAKER_FEE_DISCOUNT_FACTOR,
  MAKER_LADDER_WEIGHTS,
  MIN_REWARD_RISK_RATIO,
  clampStopPrice,
  computeConstantRiskWeight,
  deriveSqrtPriceLadderRungs,
  evaluateFeeBarrier,
  interpolateSqrtRungs,
}

const DEFAULT_RISK_BUDGET = DEFAULT_MAKER_RISK_BUDGET

/**
 * Evaluate a full sqrt(P) Maker limit-order ladder with fee barrier, constant-risk weight,
 * Maker fee discount, and absorbing-barrier first-passage fill probabilities.
 */
export function evaluateSqrtMakerLadder({
  signalClose,
  startPrice = null,
  endPrice = null,
  floorPrice = null,
  ceilingPrice = null,
  deltaLow = null,
  deltaHigh = null,
  minStepBps = 0,
  side = 'buy',
  targetPrice = null,
  stopPrice = null,
  maxRiskDistance = 0.12,
  roundtripFeeRate = 0.001,
  makerFeeRate = null,
  makerFeeFactor = MAKER_FEE_DISCOUNT_FACTOR,
  riskBudget = DEFAULT_RISK_BUDGET,
  causalState = null,
  horizonSessions = null,
} = {}) {
  const safeSide = side === 'sell' ? 'sell' : 'buy'
  const resolvedFloor = positive(floorPrice) ?? positive(deltaLow) ?? positive(stopPrice)
  const resolvedCeiling = positive(ceilingPrice) ?? positive(deltaHigh) ?? positive(stopPrice)
  const rungs = deriveSqrtPriceLadderRungs({
    startPrice,
    endPrice,
    signalClose,
    floorPrice: resolvedFloor,
    ceilingPrice: resolvedCeiling,
    deltaLow,
    deltaHigh,
    minStepBps,
    side: safeSide,
  })
  if (!rungs.length) {
    return { status: 'invalid-input', rungs: [], feeBarrier: null, passed: false, executionAuthority: 'none' }
  }
  const weightedLimitEntry = rungs.reduce((sum, rung) => sum + rung.limitPrice * rung.weight, 0)
  const clampedStop = clampStopPrice({
    side: safeSide,
    entryPrice: weightedLimitEntry,
    candidateStop: positive(stopPrice) ?? (safeSide === 'sell' ? resolvedCeiling : resolvedFloor),
    maxRiskDistance,
  })
  const resolvedMakerFeeFactor =
    Number.isFinite(makerFeeFactor) && makerFeeFactor >= 0 ? makerFeeFactor : MAKER_FEE_DISCOUNT_FACTOR
  const effectiveMakerFeeRate =
    Number.isFinite(makerFeeRate) && makerFeeRate >= 0 ? makerFeeRate : roundtripFeeRate * resolvedMakerFeeFactor
  const feeBarrier = positive(targetPrice)
    ? evaluateFeeBarrier({
        expectedEntryPrice: weightedLimitEntry,
        targetPrice,
        stopPrice: clampedStop,
        side: safeSide,
        roundtripFeeRate,
      })
    : null
  const constantRiskWeight = computeConstantRiskWeight({
    riskBudget,
    entryPrice: weightedLimitEntry,
    stopPrice: clampedStop,
  })

  const discreteHorizon = positive(horizonSessions)
    ? Math.max(1, Math.min(FIRST_PASSAGE_LIMITS.maxSessions, Math.ceil(horizonSessions)))
    : null
  const causalReady = causalState?.status === 'ready' && positive(causalState?.markPrice) !== null
  const evaluatedRungs = rungs.map((rung) => {
    const rungFeeBarrier = positive(targetPrice)
      ? evaluateFeeBarrier({
          expectedEntryPrice: rung.limitPrice,
          targetPrice,
          stopPrice: clampedStop,
          side: safeSide,
          roundtripFeeRate,
        })
      : null
    let passage = {
      passageStatus: 'unavailable',
      fillBeforeTargetProb: null,
      targetBeforeFillProb: null,
      neitherProb: null,
      medianSessionsToFill: null,
    }
    if (causalReady && discreteHorizon && positive(targetPrice)) {
      const spot = causalState.markPrice
      const tol = Math.max(spot, 1) * 1e-9
      if (safeSide === 'buy' && rung.limitPrice >= spot - tol) {
        passage = {
          passageStatus: 'ready',
          fillBeforeTargetProb: 1,
          targetBeforeFillProb: 0,
          neitherProb: 0,
          medianSessionsToFill: 0,
        }
      } else if (safeSide === 'sell' && rung.limitPrice <= spot + tol) {
        passage = {
          passageStatus: 'ready',
          fillBeforeTargetProb: 1,
          targetBeforeFillProb: 0,
          neitherProb: 0,
          medianSessionsToFill: 0,
        }
      } else if (safeSide === 'buy' && rung.limitPrice < spot && spot < targetPrice) {
        const fp = solveFirstPassage({
          state: causalState,
          lowerPrice: rung.limitPrice,
          upperPrice: targetPrice,
          horizonSessions: discreteHorizon,
        })
        if (fp.status === 'ready') {
          passage = {
            passageStatus: 'ready',
            fillBeforeTargetProb: fp.lowerProbability,
            targetBeforeFillProb: fp.upperProbability,
            neitherProb: fp.survivalProbability,
            medianSessionsToFill: fp.conditionalMedianSessions.lower,
          }
        }
      } else if (safeSide === 'sell' && targetPrice < spot && spot < rung.limitPrice) {
        const fp = solveFirstPassage({
          state: causalState,
          lowerPrice: targetPrice,
          upperPrice: rung.limitPrice,
          horizonSessions: discreteHorizon,
        })
        if (fp.status === 'ready') {
          passage = {
            passageStatus: 'ready',
            fillBeforeTargetProb: fp.upperProbability,
            targetBeforeFillProb: fp.lowerProbability,
            neitherProb: fp.survivalProbability,
            medianSessionsToFill: fp.conditionalMedianSessions.upper,
          }
        }
      }
    }
    return {
      ...rung,
      makerFeeRate: effectiveMakerFeeRate,
      feeBarrier: rungFeeBarrier,
      ...passage,
    }
  })

  const readyRungs = evaluatedRungs.filter((rung) => Number.isFinite(rung.fillBeforeTargetProb))
  const expectedFillShare = readyRungs.length
    ? readyRungs.reduce((sum, rung) => sum + rung.weight * rung.fillBeforeTargetProb, 0)
    : null
  const probWeightedDenom = readyRungs.reduce((sum, rung) => sum + rung.weight * rung.fillBeforeTargetProb, 0)
  const probabilityWeightedEntryPrice =
    probWeightedDenom > 0
      ? readyRungs.reduce((sum, rung) => sum + rung.weight * rung.fillBeforeTargetProb * rung.limitPrice, 0) /
        probWeightedDenom
      : null
  const expectedGrossReturn =
    positive(targetPrice) && weightedLimitEntry > 0
      ? safeSide === 'buy'
        ? (targetPrice - weightedLimitEntry) / weightedLimitEntry
        : (weightedLimitEntry - targetPrice) / weightedLimitEntry
      : null
  const expectedNetReturn = expectedGrossReturn !== null ? expectedGrossReturn - effectiveMakerFeeRate : null

  return {
    status: readyRungs.length ? 'ready' : 'geometry-only',
    side: safeSide,
    rungs: evaluatedRungs,
    weightedLimitEntry,
    clampedStop,
    roundtripFeeRate,
    makerFeeRate: effectiveMakerFeeRate,
    makerFeeFactor: resolvedMakerFeeFactor,
    constantRiskWeight,
    feeBarrier,
    passed: feeBarrier ? feeBarrier.passed : true,
    expectedFillShare,
    probabilityWeightedEntryPrice,
    expectedGrossReturn,
    expectedNetReturn,
    executionAuthority: 'none',
  }
}

/**
 * Resolve causal next-bar Maker limit-ladder fills on bar t+1.
 * Any rung with limitPrice >= row.low fills at min(row.open, limitPrice) with Maker fee discount.
 */
export function resolveMakerLadderEntry({
  signal,
  row,
  index,
  feeRate,
  makerFeeRate = null,
  makerFeeFactor = MAKER_FEE_DISCOUNT_FACTOR,
  riskBudget = DEFAULT_RISK_BUDGET,
  minRewardRiskRatio = MIN_REWARD_RISK_RATIO,
  minFeeMultiplier = FEE_BARRIER_MULTIPLIER,
  minStepBps = 0,
}) {
  if (!signal || signal.side !== 'buy' || !row) return null
  const signalClose = positive(signal.signalClose)
  if (!signalClose) return null
  const effectiveStop = positive(signal.maxRiskDistance)
    ? clampStopPrice({
        side: 'buy',
        entryPrice: signalClose,
        candidateStop: signal.stopPrice,
        maxRiskDistance: signal.maxRiskDistance,
      })
    : positive(signal.stopPrice)
  if (!effectiveStop || !(effectiveStop < signalClose)) return null

  const rawFloor = positive(signal.floorPrice) ?? positive(signal.deltaLow) ?? effectiveStop
  const floorCandidate = Math.max(effectiveStop, Math.min(rawFloor, signalClose * (1 - 1e-6)))
  const rungs = deriveSqrtPriceLadderRungs({
    signalClose,
    floorPrice: floorCandidate,
    minStepBps: positive(signal.minStepBps) ?? minStepBps,
    side: 'buy',
  })
  if (!rungs.length || row.low <= effectiveStop) return null

  let filledWeight = 0
  let costSum = 0
  for (const rung of rungs) {
    if (row.low <= rung.limitPrice) {
      const fillPx = Number.isFinite(row.open) && row.open < rung.limitPrice ? row.open : rung.limitPrice
      if (positive(signal.targetPrice) && fillPx >= signal.targetPrice) continue
      filledWeight += rung.weight
      costSum += rung.weight * fillPx
    }
  }
  if (!(filledWeight > 0)) return null

  const avgEntry = costSum / filledWeight
  const risk = avgEntry - effectiveStop
  if (!(risk > 0)) return null
  const roundtripFeeRate = positive(signal.roundtripFeeRate) ?? (Number.isFinite(feeRate) && feeRate >= 0 ? feeRate : 0)
  if (positive(signal.targetPrice)) {
    const barrier = evaluateFeeBarrier({
      expectedEntryPrice: avgEntry,
      targetPrice: signal.targetPrice,
      stopPrice: effectiveStop,
      side: 'buy',
      roundtripFeeRate,
      minFeeMultiplier,
      minRewardRiskRatio,
    })
    if (!barrier.passed) return null
  }

  const resolvedFactor =
    Number.isFinite(makerFeeFactor) && makerFeeFactor >= 0 ? makerFeeFactor : MAKER_FEE_DISCOUNT_FACTOR
  const resolvedMakerFee =
    Number.isFinite(makerFeeRate) && makerFeeRate >= 0
      ? makerFeeRate
      : Number.isFinite(signal.makerFeeRate) && signal.makerFeeRate >= 0
        ? signal.makerFeeRate
        : roundtripFeeRate * resolvedFactor

  const baseRiskWeight = computeConstantRiskWeight({
    riskBudget,
    entryPrice: avgEntry,
    stopPrice: effectiveStop,
  })
  const positionWeight = baseRiskWeight * filledWeight

  return {
    ...signal,
    legLabel: `${signal.legLabel}(梯队${Math.round(filledWeight * 100)}%)`,
    entryIndex: index,
    entryDate: row.date,
    entryPrice: avgEntry,
    stopPrice: effectiveStop,
    initialStop: effectiveStop,
    ratchetTrigger: signal.ratchetTrigger ?? null,
    displayTarget: positive(signal.displayTarget) ?? positive(signal.targetPrice) ?? null,
    positionWeight,
    filledLadderFraction: filledWeight,
    breakevenLocked: false,
    feeDrag: resolvedMakerFee,
  }
}

export function openTrendAtOpen(signal, row, index, feeRate, options = DEFAULT_RISK_BUDGET) {
  const opts = typeof options === 'number' ? { riskBudget: options } : (options ?? {})
  const riskBudget = positive(opts.riskBudget) ?? DEFAULT_RISK_BUDGET
  const maxRiskDistance = positive(opts.maxRiskDistance) ?? positive(signal?.maxRiskDistance) ?? 0.12
  const maxGapRatio = positive(opts.maxGapRatio) ?? positive(signal?.maxGapRatio)
  const open = positive(row?.open) ?? positive(row?.close)
  if (!open || !signal || open <= signal.stopPrice) return null
  if (maxGapRatio && positive(signal.signalClose) && (open - signal.signalClose) / signal.signalClose > maxGapRatio) {
    return null
  }
  const rebasedStop = clampStopPrice({
    side: 'buy',
    entryPrice: open,
    candidateStop: signal.stopPrice,
    maxRiskDistance,
  })
  if (!rebasedStop || !(rebasedStop < open)) return null
  const positionWeight = computeConstantRiskWeight({ riskBudget, entryPrice: open, stopPrice: rebasedStop })
  if (!(positionWeight > 0)) return null
  const roundtripFee = Number.isFinite(feeRate) && feeRate >= 0 ? feeRate : 0
  const risk = open - rebasedStop
  const isUncapped = signal.trailMode === 'uncapped-cost-low-close'
  const rebasedRatchet =
    isUncapped && positive(signal.ratchetTrigger) ? open + 2.5 * risk : (signal.ratchetTrigger ?? null)
  const rebasedDisplayTarget = positive(signal.displayTarget)
    ? isUncapped
      ? Math.max(signal.displayTarget, open + 2.5 * risk)
      : signal.displayTarget
    : positive(signal.targetPrice)
  return {
    ...signal,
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

export function checkSpotExit(trade, row, market, index) {
  const heldSessions = index - trade.entryIndex + 1
  if (row.low <= trade.stopPrice) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: Math.min(row.open, trade.stopPrice),
      reason: trade.breakevenLocked ? '锁利离场' : '止损离场',
      heldSessions,
    }
  }
  if (positive(trade.targetPrice) && row.high >= trade.targetPrice) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: Math.max(row.open, trade.targetPrice),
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
  if (!trade.breakevenLocked && positive(trade.ratchetTrigger) && row.high >= trade.ratchetTrigger) {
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

export function finalizeSpotTrade(trade, exit) {
  const rawGross = exit.exitPrice / trade.entryPrice - 1
  const weight = trade.positionWeight ?? 1
  return {
    leg: trade.leg,
    legLabel: trade.legLabel,
    side: 'buy',
    signalDate: trade.signalDate,
    entryDate: trade.entryDate,
    entryPrice: trade.entryPrice,
    exitDate: exit.exitDate,
    exitPrice: exit.exitPrice,
    stopPrice: trade.stopPrice,
    ...(positive(trade.initialStop) ? { initialStop: trade.initialStop } : {}),
    targetPrice:
      trade.trailMode === 'uncapped-cost-low-close' ? null : (trade.targetPrice ?? trade.displayTarget ?? null),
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

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
