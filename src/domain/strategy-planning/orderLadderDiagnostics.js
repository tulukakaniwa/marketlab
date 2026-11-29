import { FIRST_PASSAGE_LIMITS, solveFirstPassage } from '../market-model/firstPassage.js'
import {
  MAKER_FEE_DISCOUNT_FACTOR,
  MAKER_LADDER_WEIGHTS,
  computeConstantRiskWeight,
  evaluateFeeBarrier,
  interpolateSqrtRungs,
} from './makerLadderExecution.js'

/**
 * Pure research/diagnostic query over simulated OrderPlan ladders:
 * 1. Computes log-uniform (`geometricPrice`) and sqrt(P)-geometric (`sqrtPrice`) rung prices
 *    alongside OrderPlan's deterministic arithmetic rungs.
 * 2. Evaluates absorbing Markov-switching first-passage probabilities (fill-before-target vs target-before-fill)
 *    for each limit rung and stop-vs-target barrier passage from current markPrice.
 *
 * Strictly read-only diagnostic: executionAuthority = 'none', never mutates OrderPlan prices or notionals.
 */
export function evaluateOrderLadderDiagnostics({
  orders = [],
  side = null,
  markPrice = null,
  addToPrice = null,
  stopPrice = null,
  targetPrice = null,
  horizonSessions = null,
  causalState = null,
  roundtripFeeRate = 0,
  riskBudget = null,
  makerFeeFactor = MAKER_FEE_DISCOUNT_FACTOR,
} = {}) {
  const safeOrders = Array.isArray(orders) ? orders.filter((item) => item && positive(item.price)) : []
  const resolvedSide = side ?? safeOrders[0]?.side ?? null
  const startPrice = positive(markPrice) ?? positive(safeOrders[0]?.price)
  const endPrice = positive(addToPrice) ?? positive(safeOrders.at(-1)?.price)
  const rawHorizon = positive(horizonSessions) ?? positive(safeOrders[0]?.formulaHorizonSessions)
  const discreteHorizon = rawHorizon
    ? Math.max(1, Math.min(FIRST_PASSAGE_LIMITS.maxSessions, Math.ceil(rawHorizon)))
    : null
  const causalReady = causalState?.status === 'ready' && positive(causalState?.markPrice) !== null
  const resolvedStop = positive(stopPrice) ?? positive(safeOrders[0]?.stopPrice)
  const resolvedTarget = positive(targetPrice) ?? positive(safeOrders[0]?.targetPrice)
  const hasFeeRate = Number.isFinite(roundtripFeeRate) && roundtripFeeRate >= 0
  const makerFeeDrag = hasFeeRate ? roundtripFeeRate * makerFeeFactor : null

  const rungWeights =
    safeOrders.length === MAKER_LADDER_WEIGHTS.length
      ? MAKER_LADDER_WEIGHTS
      : safeOrders.map(() => 1 / Math.max(safeOrders.length, 1))
  const sqrtRungs =
    startPrice !== null && endPrice !== null ? interpolateSqrtRungs({ startPrice, endPrice, weights: rungWeights }) : []

  const rungDiagnostics = safeOrders.map((order, index) => {
    const count = safeOrders.length
    const weight = count > 1 ? index / (count - 1) : 0
    const geometricPrice =
      startPrice !== null && endPrice !== null ? Math.pow(startPrice, 1 - weight) * Math.pow(endPrice, weight) : null
    const geometricDeltaBps =
      geometricPrice !== null && order.price > 0 ? ((geometricPrice - order.price) / order.price) * 10000 : null
    const sqrtPrice = sqrtRungs[index]?.limitPrice ?? null
    const sqrtPriceDeltaBps =
      sqrtPrice !== null && order.price > 0 ? ((sqrtPrice - order.price) / order.price) * 10000 : null
    const makerWeight = rungWeights[index] ?? 1 / count
    const passage =
      causalReady && discreteHorizon !== null
        ? evaluateRungPassage({ order, causalState, horizonSessions: discreteHorizon })
        : unavailableRungPassage(causalReady ? 'missing-horizon' : 'causal-model-not-ready')
    const sqrtPassage =
      sqrtPrice !== null && Math.abs(sqrtPrice - order.price) <= 1e-12
        ? passage
        : causalReady && discreteHorizon !== null && sqrtPrice !== null
          ? evaluateRungPassage({
              order: { ...order, price: sqrtPrice, side: order.side ?? resolvedSide },
              causalState,
              horizonSessions: discreteHorizon,
            })
          : unavailableRungPassage(causalReady ? 'missing-horizon' : 'causal-model-not-ready')
    const rungTarget = positive(order.targetPrice) ?? resolvedTarget
    const rungStop = positive(order.stopPrice) ?? resolvedStop
    const rungFeeBarrier =
      rungTarget && rungStop && Number.isFinite(roundtripFeeRate) && roundtripFeeRate > 0
        ? evaluateFeeBarrier({
            expectedEntryPrice: sqrtPrice ?? order.price,
            targetPrice: rungTarget,
            stopPrice: rungStop,
            side: (order.side ?? resolvedSide) === 'sell' ? 'sell' : 'buy',
            roundtripFeeRate,
          })
        : null

    return {
      index,
      role: order.role ?? null,
      side: order.side ?? resolvedSide,
      arithmeticPrice: order.price,
      geometricPrice,
      arithmeticMinusGeometric: geometricPrice !== null ? order.price - geometricPrice : null,
      geometricDeltaBps,
      sqrtPrice,
      sqrtPriceDeltaBps,
      makerWeight,
      makerFeeDrag,
      rungFeeBarrier,
      sqrtPassage,
      notional: positiveOrZero(order.notional),
      amount: positiveOrZero(order.amount),
      targetPrice: positive(order.targetPrice),
      ...passage,
    }
  })

  const markBarrierPassage =
    causalReady && discreteHorizon !== null
      ? evaluateMarkBarrierPassage({
          side: resolvedSide,
          stopPrice: resolvedStop,
          targetPrice: resolvedTarget,
          causalState,
          horizonSessions: discreteHorizon,
        })
      : null

  const summary = summarizeLadder(rungDiagnostics)
  const sqrtLadderSummary = summarizeSqrtLadder({
    rungs: rungDiagnostics,
    startPrice,
    stopPrice: resolvedStop,
    targetPrice: resolvedTarget,
    side: resolvedSide,
    roundtripFeeRate,
    makerFeeFactor,
    riskBudget,
  })
  const hasPassage = rungDiagnostics.some((item) => Number.isFinite(item.fillBeforeTargetProb))

  return {
    status: !rungDiagnostics.length ? 'no-orders' : hasPassage ? 'ready' : 'geometry-only',
    side: resolvedSide,
    markPrice: startPrice,
    addToPrice: endPrice,
    requestedHorizonSessions: rawHorizon,
    computedHorizonSessions: discreteHorizon,
    orders: rungDiagnostics,
    markBarrierPassage,
    ...summary,
    sqrtLadderSummary,
    geometryClaimClass: 'exact-identity',
    passageClaimClass: hasPassage ? 'conditional-model-probability' : 'missing-input',
    executionAuthority: 'none',
  }
}

function evaluateRungPassage({ order, causalState, horizonSessions }) {
  const spot = causalState.markPrice
  const limit = order.price
  const target = positive(order.targetPrice)
  const tol = Math.max(spot, 1) * 1e-9

  if (order.side === 'buy') {
    if (limit >= spot - tol) {
      return immediateFillPassage()
    }
    if (target === null || !(limit < spot && spot < target)) {
      return unavailableRungPassage('invalid-buy-corridor')
    }
    const fp = solveFirstPassage({
      state: causalState,
      lowerPrice: limit,
      upperPrice: target,
      horizonSessions,
    })
    if (fp.status !== 'ready') return unavailableRungPassage(fp.reason ?? fp.status)
    return {
      passageStatus: 'ready',
      passageMode: 'absorbing-corridor',
      fillBeforeTargetProb: fp.lowerProbability,
      targetBeforeFillProb: fp.upperProbability,
      neitherProb: fp.survivalProbability,
      medianSessionsToFill: fp.conditionalMedianSessions.lower,
    }
  }

  if (order.side === 'sell') {
    if (limit <= spot + tol) {
      return immediateFillPassage()
    }
    if (target === null || !(target < spot && spot < limit)) {
      return unavailableRungPassage('invalid-sell-corridor')
    }
    const fp = solveFirstPassage({
      state: causalState,
      lowerPrice: target,
      upperPrice: limit,
      horizonSessions,
    })
    if (fp.status !== 'ready') return unavailableRungPassage(fp.reason ?? fp.status)
    return {
      passageStatus: 'ready',
      passageMode: 'absorbing-corridor',
      fillBeforeTargetProb: fp.upperProbability,
      targetBeforeFillProb: fp.lowerProbability,
      neitherProb: fp.survivalProbability,
      medianSessionsToFill: fp.conditionalMedianSessions.upper,
    }
  }

  return unavailableRungPassage('unknown-order-side')
}

function evaluateMarkBarrierPassage({ side, stopPrice, targetPrice, causalState, horizonSessions }) {
  const spot = causalState.markPrice
  if (stopPrice === null || targetPrice === null) return null
  if (side === 'buy' && stopPrice < spot && spot < targetPrice) {
    const fp = solveFirstPassage({
      state: causalState,
      lowerPrice: stopPrice,
      upperPrice: targetPrice,
      horizonSessions,
    })
    if (fp.status !== 'ready') return null
    return {
      status: 'ready',
      stopBeforeTargetProb: fp.lowerProbability,
      targetBeforeStopProb: fp.upperProbability,
      survivalProb: fp.survivalProbability,
      medianSessionsToTarget: fp.conditionalMedianSessions.upper,
      medianSessionsToStop: fp.conditionalMedianSessions.lower,
    }
  }
  if (side === 'sell' && targetPrice < spot && spot < stopPrice) {
    const fp = solveFirstPassage({
      state: causalState,
      lowerPrice: targetPrice,
      upperPrice: stopPrice,
      horizonSessions,
    })
    if (fp.status !== 'ready') return null
    return {
      status: 'ready',
      stopBeforeTargetProb: fp.upperProbability,
      targetBeforeStopProb: fp.lowerProbability,
      survivalProb: fp.survivalProbability,
      medianSessionsToTarget: fp.conditionalMedianSessions.lower,
      medianSessionsToStop: fp.conditionalMedianSessions.upper,
    }
  }
  return null
}

function summarizeLadder(rungs) {
  const totalPlannedNotional = rungs.reduce((sum, item) => sum + item.notional, 0)
  const pricedRungs = rungs.filter((item) => Number.isFinite(item.fillBeforeTargetProb))
  if (!pricedRungs.length) {
    return {
      totalPlannedNotional,
      expectedFilledNotional: null,
      expectedFillShare: null,
      probabilityWeightedEntryPrice: null,
    }
  }
  const expectedFilledNotional = pricedRungs.reduce((sum, item) => sum + item.notional * item.fillBeforeTargetProb, 0)
  const expectedFilledAmount = pricedRungs.reduce(
    (sum, item) =>
      sum + (item.arithmeticPrice > 0 ? (item.notional / item.arithmeticPrice) * item.fillBeforeTargetProb : 0),
    0,
  )
  return {
    totalPlannedNotional,
    expectedFilledNotional,
    expectedFillShare: totalPlannedNotional > 0 ? expectedFilledNotional / totalPlannedNotional : null,
    probabilityWeightedEntryPrice: expectedFilledAmount > 0 ? expectedFilledNotional / expectedFilledAmount : null,
  }
}

function immediateFillPassage() {
  return {
    passageStatus: 'ready',
    passageMode: 'at-or-through-mark',
    fillBeforeTargetProb: 1,
    targetBeforeFillProb: 0,
    neitherProb: 0,
    medianSessionsToFill: 0,
  }
}

function unavailableRungPassage(reason) {
  return {
    passageStatus: 'unavailable',
    passageMode: reason,
    fillBeforeTargetProb: null,
    targetBeforeFillProb: null,
    neitherProb: null,
    medianSessionsToFill: null,
  }
}

function summarizeSqrtLadder({
  rungs,
  startPrice,
  stopPrice,
  targetPrice,
  side,
  roundtripFeeRate,
  makerFeeFactor,
  riskBudget,
}) {
  const ready = rungs.filter((item) => Number.isFinite(item.sqrtPassage?.fillBeforeTargetProb))
  const expectedSqrtFillShare = ready.length
    ? ready.reduce((sum, item) => sum + item.makerWeight * item.sqrtPassage.fillBeforeTargetProb, 0)
    : null
  const probWeightSum = ready.reduce((sum, item) => sum + item.makerWeight * item.sqrtPassage.fillBeforeTargetProb, 0)
  const probabilityWeightedSqrtEntryPrice =
    probWeightSum > 0
      ? ready.reduce(
          (sum, item) => sum + item.makerWeight * item.sqrtPassage.fillBeforeTargetProb * item.sqrtPrice,
          0,
        ) / probWeightSum
      : null
  const weightedSqrtPrice = rungs.every((item) => Number.isFinite(item.sqrtPrice))
    ? rungs.reduce((sum, item) => sum + item.makerWeight * item.sqrtPrice, 0)
    : startPrice
  const constantRiskWeight =
    positive(riskBudget) && weightedSqrtPrice && stopPrice
      ? computeConstantRiskWeight({ riskBudget, entryPrice: weightedSqrtPrice, stopPrice })
      : null
  const feeBarrier =
    weightedSqrtPrice && targetPrice && stopPrice && Number.isFinite(roundtripFeeRate) && roundtripFeeRate > 0
      ? evaluateFeeBarrier({
          expectedEntryPrice: weightedSqrtPrice,
          targetPrice,
          stopPrice,
          side: side === 'sell' ? 'sell' : 'buy',
          roundtripFeeRate,
        })
      : null
  const makerFeeDiscountBps =
    Number.isFinite(roundtripFeeRate) && roundtripFeeRate > 0 ? roundtripFeeRate * (1 - makerFeeFactor) * 10000 : null
  return {
    makerWeights:
      rungs.length === MAKER_LADDER_WEIGHTS.length ? [...MAKER_LADDER_WEIGHTS] : rungs.map((r) => r.makerWeight),
    weightedSqrtPrice,
    expectedSqrtFillShare,
    probabilityWeightedSqrtEntryPrice,
    constantRiskWeight,
    feeBarrier,
    makerFeeDiscountBps,
  }
}

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

function positiveOrZero(value) {
  const next = Number(value)
  return Number.isFinite(next) && next >= 0 ? next : 0
}
