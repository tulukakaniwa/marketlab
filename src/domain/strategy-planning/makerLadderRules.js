import { FIRST_PASSAGE_LIMITS, solveFirstPassage } from '../market-model/firstPassage.js'
import { fundingCrowdingLadderSkew } from '../formulas/frontierMicrostructure.js'

export const MAKER_LADDER_WEIGHTS = Object.freeze([0.25, 0.35, 0.4])
export const MAKER_FEE_DISCOUNT_FACTOR = 0.675
export const FEE_BARRIER_MULTIPLIER = 6
export const MIN_REWARD_RISK_RATIO = 1.6
export const DEFAULT_MAKER_RISK_BUDGET = 0.04
const BOUNDARY_EPS = 1e-12

/**
 * Enforce R3.3 fee barrier & payoff asymmetry:
 *   expectedGrossSpace >= 6 * roundtripFeeRate
 *   reward / risk >= 1.6
 */
export function evaluateFeeBarrier({
  expectedEntryPrice,
  targetPrice,
  stopPrice,
  side = 'buy',
  roundtripFeeRate = 0.001,
  minFeeMultiplier = FEE_BARRIER_MULTIPLIER,
  minRewardRiskRatio = MIN_REWARD_RISK_RATIO,
} = {}) {
  const entry = positive(expectedEntryPrice)
  const target = positive(targetPrice)
  const stop = positive(stopPrice)
  const fee = Number.isFinite(roundtripFeeRate) && roundtripFeeRate >= 0 ? roundtripFeeRate : null
  if (!entry || !target || !stop || fee === null) {
    return {
      passed: false,
      feeBarrierPassed: false,
      rewardRiskPassed: false,
      grossSpace: null,
      requiredFeeBarrier: fee !== null ? minFeeMultiplier * fee : null,
      rewardRiskRatio: null,
      minRewardRiskRatio,
      roundtripFeeRate: fee,
    }
  }
  const isBuy = side !== 'sell'
  const grossSpace = isBuy ? (target - entry) / entry : (entry - target) / entry
  const requiredFeeBarrier = minFeeMultiplier * fee
  const risk = isBuy ? entry - stop : stop - entry
  const reward = isBuy ? target - entry : entry - target
  const rewardRiskRatio = risk > 0 ? reward / risk : 0
  const feeBarrierPassed = grossSpace + BOUNDARY_EPS >= requiredFeeBarrier
  const rewardRiskPassed = risk > 0 && rewardRiskRatio + BOUNDARY_EPS >= minRewardRiskRatio
  return {
    passed: feeBarrierPassed && rewardRiskPassed,
    feeBarrierPassed,
    rewardRiskPassed,
    grossSpace,
    requiredFeeBarrier,
    rewardRiskRatio,
    minRewardRiskRatio,
    roundtripFeeRate: fee,
  }
}

/**
 * Directional stop-loss clamp:
 *   - Long:  Math.max(candidateStop, entryPrice * (1 - maxRiskDistance))
 *   - Short: Math.min(candidateStop, entryPrice * (1 + maxRiskDistance))
 */
export function clampStopPrice({
  side = 'buy',
  entryPrice,
  candidateStop,
  maxRiskDistance = 0.12,
  minStopBuffer = 0.001,
} = {}) {
  const entry = positive(entryPrice)
  const rawStop = positive(candidateStop)
  if (!entry) return null
  const safeMaxRisk = Number.isFinite(maxRiskDistance) && maxRiskDistance > 0 ? maxRiskDistance : 0.12
  const safeBuffer = Number.isFinite(minStopBuffer) && minStopBuffer >= 0 ? minStopBuffer : 0.001
  if (side === 'sell') {
    const maxAllowedStop = entry * (1 + safeMaxRisk)
    const minFloorStop = entry * (1 + safeBuffer)
    const bounded = rawStop ? Math.min(rawStop, maxAllowedStop) : maxAllowedStop
    return Math.max(bounded, minFloorStop)
  }
  const minAllowedStop = entry * (1 - safeMaxRisk)
  const maxCeilStop = entry * (1 - safeBuffer)
  const bounded = rawStop ? Math.max(rawStop, minAllowedStop) : minAllowedStop
  return Math.min(bounded, maxCeilStop)
}

/**
 * Constant risk-budget dynamic sizing:
 *   w = min(maxWeight, RiskBudget / StopDistance)
 */
export function computeConstantRiskWeight({
  riskBudget = DEFAULT_MAKER_RISK_BUDGET,
  entryPrice,
  stopPrice,
  maxWeight = 1,
  minStopDistance = 1e-6,
} = {}) {
  const entry = positive(entryPrice)
  const stop = positive(stopPrice)
  const budget = Number.isFinite(riskBudget) && riskBudget > 0 ? riskBudget : null
  if (!entry || !stop || !budget) return 0
  const stopDistance = Math.abs(entry - stop) / entry
  if (!(stopDistance > 0)) return 0
  return Math.min(maxWeight, budget / Math.max(stopDistance, minStopDistance))
}

/**
 * Interpolate rungs uniformly in sqrt(P) space between startPrice and endPrice:
 *   P_k = ((1 - t_k) * sqrt(P_start) + t_k * sqrt(P_end))^2
 */
export function interpolateSqrtRungs({ startPrice, endPrice, weights = MAKER_LADDER_WEIGHTS } = {}) {
  const pStart = positive(startPrice)
  const pEnd = positive(endPrice)
  if (!pStart || !pEnd || !Array.isArray(weights) || weights.length === 0) return []
  const sqrtStart = Math.sqrt(pStart)
  const sqrtEnd = Math.sqrt(pEnd)
  const count = weights.length
  return weights.map((weight, idx) => {
    const t = count > 1 ? idx / (count - 1) : 0
    const sqrtP = (1 - t) * sqrtStart + t * sqrtEnd
    return {
      level: idx + 1,
      limitPrice: idx === 0 ? pStart : idx === count - 1 ? pEnd : sqrtP * sqrtP,
      weight,
    }
  })
}

/**
 * Construct a 3-rung sqrt(P)-geometric Maker limit-order ladder directly from the
 * caller's formula corridor ([startPrice/signalClose, floorPrice|deltaLow] for buy,
 * [startPrice/signalClose, ceilingPrice|deltaHigh] for sell).
 * Equal spacing in sqrt(P) preserves constant concentrated-liquidity curvature across rungs.
 */
export function deriveSqrtPriceLadderRungs({
  startPrice = null,
  endPrice = null,
  signalClose = null,
  floorPrice = null,
  ceilingPrice = null,
  deltaLow = null,
  deltaHigh = null,
  side = 'buy',
  minStepBps = 0,
  weights = MAKER_LADDER_WEIGHTS,
} = {}) {
  const stepFrac = Number.isFinite(minStepBps) && minStepBps > 0 ? minStepBps / 10000 : 0
  if (side === 'sell') {
    const lowerBound = positive(startPrice) ?? (positive(signalClose) ? signalClose * (1 + stepFrac) : null)
    const upperBound = positive(endPrice) ?? positive(ceilingPrice) ?? positive(deltaHigh)
    if (!lowerBound || !upperBound || !(upperBound > lowerBound)) return []
    return interpolateSqrtRungs({ startPrice: lowerBound, endPrice: upperBound, weights })
  }
  const upperBound = positive(startPrice) ?? (positive(signalClose) ? signalClose * (1 - stepFrac) : null)
  const lowerBound = positive(endPrice) ?? positive(floorPrice) ?? positive(deltaLow)
  if (!upperBound || !lowerBound || !(upperBound > lowerBound)) return []
  return interpolateSqrtRungs({ startPrice: upperBound, endPrice: lowerBound, weights })
}

export function resolveCrowdingSkewedRungs({
  rungs,
  markPrice,
  stopPrice,
  side = 'buy',
  fundingCrowding = null,
  crowdingScale = 0.001,
  maxSkew = 0.5,
} = {}) {
  if (
    side !== 'buy' ||
    !Number.isFinite(fundingCrowding) ||
    fundingCrowding <= 0 ||
    !Array.isArray(rungs) ||
    !rungs.length ||
    !Number.isFinite(stopPrice) ||
    stopPrice <= 0 ||
    stopPrice >= rungs.at(-1).limitPrice ||
    !Number.isFinite(markPrice) ||
    markPrice < rungs[0].limitPrice
  ) {
    return { rungs, skewFraction: 0 }
  }
  const skewed = fundingCrowdingLadderSkew({
    markPrice,
    stopPrice,
    rungs,
    fundingCrowding,
    crowdingScale,
    maxSkew,
  })
  return skewed ? { rungs: skewed.rungs, skewFraction: skewed.skewFraction } : { rungs, skewFraction: 0 }
}

export function resolveRungFirstPassage({ rung, side, causalState, horizonSessions, targetPrice }) {
  const unavailable = {
    passageStatus: 'unavailable',
    fillBeforeTargetProb: null,
    targetBeforeFillProb: null,
    neitherProb: null,
    medianSessionsToFill: null,
  }
  const discreteHorizon = positive(horizonSessions)
    ? Math.max(1, Math.min(FIRST_PASSAGE_LIMITS.maxSessions, Math.ceil(horizonSessions)))
    : null
  const causalReady = causalState?.status === 'ready' && positive(causalState?.markPrice) !== null
  if (!causalReady || !discreteHorizon || !positive(targetPrice)) return unavailable

  const spot = causalState.markPrice
  const tol = Math.max(spot, 1) * 1e-9
  if ((side === 'buy' && rung.limitPrice >= spot - tol) || (side === 'sell' && rung.limitPrice <= spot + tol)) {
    return {
      passageStatus: 'ready',
      fillBeforeTargetProb: 1,
      targetBeforeFillProb: 0,
      neitherProb: 0,
      medianSessionsToFill: 0,
    }
  }
  if (side === 'buy' && rung.limitPrice < spot && spot < targetPrice) {
    const fp = solveFirstPassage({
      state: causalState,
      lowerPrice: rung.limitPrice,
      upperPrice: targetPrice,
      horizonSessions: discreteHorizon,
    })
    if (fp.status === 'ready') {
      return {
        passageStatus: 'ready',
        fillBeforeTargetProb: fp.lowerProbability,
        targetBeforeFillProb: fp.upperProbability,
        neitherProb: fp.survivalProbability,
        medianSessionsToFill: fp.conditionalMedianSessions.lower,
      }
    }
  } else if (side === 'sell' && targetPrice < spot && spot < rung.limitPrice) {
    const fp = solveFirstPassage({
      state: causalState,
      lowerPrice: targetPrice,
      upperPrice: rung.limitPrice,
      horizonSessions: discreteHorizon,
    })
    if (fp.status === 'ready') {
      return {
        passageStatus: 'ready',
        fillBeforeTargetProb: fp.upperProbability,
        targetBeforeFillProb: fp.lowerProbability,
        neitherProb: fp.survivalProbability,
        medianSessionsToFill: fp.conditionalMedianSessions.upper,
      }
    }
  }
  return unavailable
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
