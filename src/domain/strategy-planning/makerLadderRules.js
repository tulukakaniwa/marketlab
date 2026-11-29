import { FIRST_PASSAGE_LIMITS, solveFirstPassage } from '../market-model/firstPassage.js'
import { fundingCrowdingLadderSkew } from '../formulas/frontierMicrostructure.js'
import { solveOuBarrierPassage } from '../formulas/ouBarrierPassage.js'

export const DEFAULT_LADDER_RUNG_COUNT = 3
export const MAKER_FEE_DISCOUNT_FACTOR = 0.675
export const FEE_BARRIER_MULTIPLIER = 6
export const MIN_REWARD_RISK_RATIO = 1.6
export const DEFAULT_MAKER_RISK_BUDGET = 0.04
export const DEFAULT_QUEUE_PHI0 = 0.2
export const DEFAULT_GAP_FLOOR_K = 2.0
const BOUNDARY_EPS = 1e-12

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value))
}

function uniformWeights(count) {
  const n = Math.max(1, Math.floor(Number(count) || DEFAULT_LADDER_RUNG_COUNT))
  return Array.from({ length: n }, () => 1 / n)
}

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
 * R4.2 Constant risk-budget dynamic sizing with Yang-Zhang gap floor:
 *   w = min(maxWeight, RiskBudget / max(StopDistance, kGap * sigmaYzBar + 2 * slippageRate, minStopDistance))
 */
export function computeConstantRiskWeight({
  riskBudget = DEFAULT_MAKER_RISK_BUDGET,
  entryPrice,
  stopPrice,
  stopDistance: explicitStopDistance = null,
  sigmaYzBar = 0,
  kGap = DEFAULT_GAP_FLOOR_K,
  slippageRate = 0,
  maxWeight = 1,
  minStopDistance = 1e-6,
} = {}) {
  const budget = Number.isFinite(riskBudget) && riskBudget > 0 ? riskBudget : null
  if (!budget) return 0
  let stopDistance = positive(explicitStopDistance)
  if (stopDistance === null) {
    const entry = positive(entryPrice)
    const stop = positive(stopPrice)
    if (!entry || !stop) return 0
    stopDistance = Math.abs(entry - stop) / entry
  }
  if (!(stopDistance > 0)) return 0
  const safeSigma = Number.isFinite(sigmaYzBar) && sigmaYzBar > 0 ? sigmaYzBar : 0
  const safeK = Number.isFinite(kGap) && kGap >= 0 ? kGap : DEFAULT_GAP_FLOOR_K
  const safeSlip = Number.isFinite(slippageRate) && slippageRate >= 0 ? slippageRate : 0
  const gapFloor = safeK * safeSigma + 2 * safeSlip
  const effectiveStop = Math.max(stopDistance, gapFloor, minStopDistance)
  return Math.min(maxWeight, budget / effectiveStop)
}

/**
 * R4.3 Penetration-depth queue fill model:
 *   - 0 if limit price is untouched
 *   - phi0 (default 0.20) at exact zero-penetration touch
 *   - scales smoothly to 1.0 as wick penetration reaches atrWick
 */
export function computeQueuePenetrationFill({
  side = 'buy',
  limitPrice,
  bar,
  atrWick = null,
  phi0 = DEFAULT_QUEUE_PHI0,
} = {}) {
  const limit = positive(limitPrice)
  if (!limit || !bar) return 0
  const low = Number(bar.low)
  const high = Number(bar.high)
  const open = Number(bar.open)
  if (!Number.isFinite(low) || !Number.isFinite(high)) return 0
  const safePhi0 = Number.isFinite(phi0) ? clamp01(phi0) : DEFAULT_QUEUE_PHI0

  const isBuy = side !== 'sell'
  const touched = isBuy ? low <= limit : high >= limit
  if (!touched) return 0

  let penetration = isBuy ? Math.max(0, limit - low) : Math.max(0, high - limit)
  if (Number.isFinite(open)) {
    if (isBuy && open < limit) penetration = Math.max(penetration, limit - open)
    if (!isBuy && open > limit) penetration = Math.max(penetration, open - limit)
  }

  const barRange = Math.max(high - low, 0)
  const scale = positive(atrWick) ?? Math.max(barRange * 0.5, limit * 0.005)
  const ratio = scale > 0 ? clamp01(penetration / scale) : 1
  return clamp01(safePhi0 + (1 - safePhi0) * ratio)
}

/**
 * Interpolate rungs uniformly in sqrt(P) space between startPrice and endPrice:
 *   P_k = ((1 - t_k) * sqrt(P_start) + t_k * sqrt(P_end))^2
 * Uses uniform 1/count prior when weights are omitted.
 */
export function interpolateSqrtRungs({ startPrice, endPrice, weights = null, count = DEFAULT_LADDER_RUNG_COUNT } = {}) {
  const pStart = positive(startPrice)
  const pEnd = positive(endPrice)
  const resolvedWeights = Array.isArray(weights) && weights.length > 0 ? weights : uniformWeights(count)
  if (!pStart || !pEnd || resolvedWeights.length === 0) return []
  const sqrtStart = Math.sqrt(pStart)
  const sqrtEnd = Math.sqrt(pEnd)
  const n = resolvedWeights.length
  return resolvedWeights.map((weight, idx) => {
    const t = n > 1 ? idx / (n - 1) : 0
    const sqrtP = (1 - t) * sqrtStart + t * sqrtEnd
    return {
      level: idx + 1,
      limitPrice: idx === 0 ? pStart : idx === n - 1 ? pEnd : sqrtP * sqrtP,
      weight,
    }
  })
}

/**
 * Construct sqrt(P)-geometric Maker limit-order ladder across the corridor.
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
  weights = null,
  count = DEFAULT_LADDER_RUNG_COUNT,
} = {}) {
  const stepFrac = Number.isFinite(minStepBps) && minStepBps > 0 ? minStepBps / 10000 : 0
  if (side === 'sell') {
    const lowerBound = positive(startPrice) ?? (positive(signalClose) ? signalClose * (1 + stepFrac) : null)
    const upperBound = positive(endPrice) ?? positive(ceilingPrice) ?? positive(deltaHigh)
    if (!lowerBound || !upperBound || !(upperBound > lowerBound)) return []
    return interpolateSqrtRungs({ startPrice: lowerBound, endPrice: upperBound, weights, count })
  }
  const upperBound = positive(startPrice) ?? (positive(signalClose) ? signalClose * (1 - stepFrac) : null)
  const lowerBound = positive(endPrice) ?? positive(floorPrice) ?? positive(deltaLow)
  if (!upperBound || !lowerBound || !(upperBound > lowerBound)) return []
  return interpolateSqrtRungs({ startPrice: upperBound, endPrice: lowerBound, weights, count })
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
    !Number.isFinite(fundingCrowding) ||
    !Array.isArray(rungs) ||
    !rungs.length ||
    !Number.isFinite(stopPrice) ||
    stopPrice <= 0 ||
    !Number.isFinite(markPrice)
  ) {
    return { rungs, skewFraction: 0 }
  }

  if (side === 'buy') {
    if (fundingCrowding <= 0 || stopPrice >= rungs.at(-1).limitPrice || markPrice < rungs[0].limitPrice) {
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

  // Mirror-symmetric short crowding skew: negative fundingRate crowds shorts,
  // shifting sell rungs upward toward stopPrice in sqrt(P) space.
  const signedCrowding = -fundingCrowding
  if (signedCrowding <= 0 || stopPrice <= rungs.at(-1).limitPrice || markPrice > rungs[0].limitPrice) {
    return { rungs, skewFraction: 0 }
  }
  const safeScale = Number.isFinite(crowdingScale) && crowdingScale > 0 ? crowdingScale : 0.001
  const safeMaxSkew = Number.isFinite(maxSkew) && maxSkew > 0 && maxSkew < 1 ? maxSkew : 0.5
  const skewFraction = safeMaxSkew * -Math.expm1(-signedCrowding / safeScale)
  const sqrtStop = Math.sqrt(stopPrice)
  const floorAboveMark = markPrice * (1 + Number.EPSILON)
  const nextRungs = rungs.map((rung) => {
    const sqrtPrime = sqrtStop - (1 - skewFraction) * (sqrtStop - Math.sqrt(rung.limitPrice))
    const rawPrice = sqrtPrime * sqrtPrime
    const bounded = Math.max(rawPrice, rung.limitPrice === markPrice ? floorAboveMark : rung.limitPrice)
    return {
      ...rung,
      limitPrice: bounded <= markPrice ? Math.max(bounded, floorAboveMark) : bounded,
      unskewedLimitPrice: rung.limitPrice,
    }
  })
  return { rungs: nextRungs, skewFraction }
}

export function resolveRungFirstPassage({ rung, side, causalState, horizonSessions, targetPrice, ouParams = null }) {
  const unavailable = {
    passageStatus: 'unavailable',
    fillBeforeTargetProb: null,
    targetBeforeFillProb: null,
    neitherProb: null,
    medianSessionsToFill: null,
  }
  const spot = positive(ouParams?.spotPrice) ?? positive(causalState?.markPrice)
  const target = positive(targetPrice)
  if (!spot || !target) return unavailable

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

  if (ouParams && positive(ouParams.sigmaAnnual) && positive(ouParams.barsPerYear) && positive(ouParams.anchorPrice)) {
    const validCorridor =
      side === 'buy' ? rung.limitPrice < spot && spot < target : target < spot && spot < rung.limitPrice
    if (validCorridor) {
      const ou = solveOuBarrierPassage({
        spotPrice: spot,
        anchorPrice: ouParams.anchorPrice,
        stopPrice: target,
        targetPrice: rung.limitPrice,
        side: side === 'buy' ? 'sell' : 'buy',
        kappaP: Number.isFinite(ouParams.kappaP) ? ouParams.kappaP : 0.05,
        muA: Number.isFinite(ouParams.muA) ? ouParams.muA : 0,
        sigmaAnnual: ouParams.sigmaAnnual,
        barsPerYear: ouParams.barsPerYear,
      })
      if (ou.valid && ou.residualU < 1e-8 && ou.relativeResidualM < 1e-8) {
        return {
          passageStatus: 'ready',
          fillBeforeTargetProb: ou.uTargetProb,
          targetBeforeFillProb: ou.stopProb,
          neitherProb: 0,
          medianSessionsToFill: ou.expectedBars,
        }
      }
    }
  }

  const discreteHorizon = positive(horizonSessions)
    ? Math.max(1, Math.min(FIRST_PASSAGE_LIMITS.maxSessions, Math.ceil(horizonSessions)))
    : null
  const causalReady = causalState?.status === 'ready' && positive(causalState?.markPrice) !== null
  if (!causalReady || !discreteHorizon) return unavailable

  if (side === 'buy' && rung.limitPrice < spot && spot < target) {
    const fp = solveFirstPassage({
      state: causalState,
      lowerPrice: rung.limitPrice,
      upperPrice: target,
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
  } else if (side === 'sell' && target < spot && spot < rung.limitPrice) {
    const fp = solveFirstPassage({
      state: causalState,
      lowerPrice: target,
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
