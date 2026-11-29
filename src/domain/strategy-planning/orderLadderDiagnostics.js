import { FIRST_PASSAGE_LIMITS } from '../market-model/firstPassage.js'
import { optimizeConditionalLadderWeights } from './conditionalLadderOptimizer.js'
import {
  MAKER_FEE_DISCOUNT_FACTOR,
  computeConstantRiskWeight,
  evaluateFeeBarrier,
  interpolateSqrtRungs,
} from './makerLadderExecution.js'
import { evaluateMarkBarrierPassage, evaluateRungPassage, unavailableRungPassage } from './orderLadderPassage.js'

/**
 * Pure research/diagnostic query over simulated OrderPlan ladders:
 * 1. Computes log-uniform (`geometricPrice`) and sqrt(P)-geometric (`sqrtPrice`) rung prices.
 * 2. Evaluates OU absorbing double-barrier passage (with Markov fallback) and conditional
 *    ladder weights from `optimizeConditionalLadderWeights`.
 *
 * Strictly read-only diagnostic: executionAuthority = 'none'.
 */
export function evaluateOrderLadderDiagnostics({
  orders = [],
  side = null,
  markPrice = null,
  addToPrice = null,
  stopPrice = null,
  targetPrice = null,
  anchorPrice = null,
  horizonSessions = null,
  causalState = null,
  roundtripFeeRate = 0,
  riskBudget = null,
  makerFeeFactor = MAKER_FEE_DISCOUNT_FACTOR,
  sigmaAnnual = null,
  sigmaYzBar = 0,
  barsPerYear = 365,
  kappaP = null,
  muA = 0,
  fundingRate = 0,
  slippageRate = 0,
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

  const rawSqrtRungs =
    startPrice !== null && endPrice !== null
      ? interpolateSqrtRungs({ startPrice, endPrice, count: Math.max(1, safeOrders.length) })
      : []

  const totalNotional = safeOrders.reduce((s, o) => s + positiveOrZero(o.notional), 0)
  const comp = causalState?.dynamics?.components?.[0]
  const resolvedBars = positive(barsPerYear) ?? 365
  const effAnnualVol =
    positive(sigmaAnnual) ??
    (positive(comp?.variancePerSession) ? Math.sqrt(comp.variancePerSession * resolvedBars) : null) ??
    (positive(sigmaYzBar) ? sigmaYzBar * Math.sqrt(resolvedBars) : null)
  const effKappaP =
    Number.isFinite(kappaP) && kappaP >= 0
      ? kappaP
      : Number.isFinite(comp?.reversionRate)
        ? comp.reversionRate
        : rawHorizon
          ? Math.LN2 / rawHorizon
          : 0.05
  const effAnchor =
    positive(anchorPrice) ??
    (positive(causalState?.equilibrium?.logPrice) ? Math.exp(causalState.equilibrium.logPrice) : null) ??
    resolvedTarget

  const ouCtx =
    effAnnualVol && resolvedStop && resolvedTarget && startPrice
      ? {
          spotPrice: startPrice,
          anchorPrice: effAnchor ?? resolvedTarget,
          kappaP: effKappaP,
          muA: Number.isFinite(muA) ? muA : 0,
          sigmaAnnual: effAnnualVol,
          barsPerYear: resolvedBars,
        }
      : null

  const orderWeightsExist = safeOrders.some((o) => positive(o.weight))
  let rungWeights
  if (orderWeightsExist && totalNotional > 0) {
    rungWeights = safeOrders.map((o) => positive(o.weight) ?? positiveOrZero(o.notional) / totalNotional)
  } else if (ouCtx && rawSqrtRungs.length > 0) {
    const opt = optimizeConditionalLadderWeights({
      side: resolvedSide === 'sell' ? 'sell' : 'buy',
      spotPrice: startPrice,
      rungs: rawSqrtRungs,
      targetPrice: resolvedTarget,
      stopPrice: resolvedStop,
      anchorPrice: ouCtx.anchorPrice,
      kappaP: ouCtx.kappaP,
      muA: ouCtx.muA,
      sigmaAnnual: ouCtx.sigmaAnnual,
      barsPerYear: ouCtx.barsPerYear,
      fundingRate,
      feeRate: hasFeeRate ? roundtripFeeRate : 0.001,
      slippageRate,
    })
    rungWeights = opt.allBlocked ? safeOrders.map(() => 0) : opt.weights
  } else if (totalNotional > 0) {
    rungWeights = safeOrders.map((o) => positiveOrZero(o.notional) / totalNotional)
  } else {
    rungWeights = safeOrders.map(() => 1 / Math.max(safeOrders.length, 1))
  }

  const sqrtRungs = rawSqrtRungs.map((r, i) => ({ ...r, weight: rungWeights[i] ?? r.weight }))
  const canEvalPassage = (causalReady && discreteHorizon !== null) || ouCtx !== null

  const rungDiagnostics = safeOrders.map((order, index) => {
    const count = safeOrders.length
    const t = count > 1 ? index / (count - 1) : 0
    const geometricPrice =
      startPrice !== null && endPrice !== null ? Math.pow(startPrice, 1 - t) * Math.pow(endPrice, t) : null
    const geometricDeltaBps =
      geometricPrice !== null && order.price > 0 ? ((geometricPrice - order.price) / order.price) * 10000 : null
    const sqrtPrice = sqrtRungs[index]?.limitPrice ?? null
    const sqrtPriceDeltaBps =
      sqrtPrice !== null && order.price > 0 ? ((sqrtPrice - order.price) / order.price) * 10000 : null
    const makerWeight = rungWeights[index] ?? 1 / count
    const passage = canEvalPassage
      ? evaluateRungPassage({ order, causalState, horizonSessions: discreteHorizon, ouCtx })
      : unavailableRungPassage(causalReady ? 'missing-horizon' : 'causal-model-not-ready')
    const sqrtPassage =
      sqrtPrice !== null && Math.abs(sqrtPrice - order.price) <= 1e-12
        ? passage
        : canEvalPassage && sqrtPrice !== null
          ? evaluateRungPassage({
              order: { ...order, price: sqrtPrice, side: order.side ?? resolvedSide },
              causalState,
              horizonSessions: discreteHorizon,
              ouCtx,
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

  const markBarrierPassage = canEvalPassage
    ? evaluateMarkBarrierPassage({
        side: resolvedSide,
        stopPrice: resolvedStop,
        targetPrice: resolvedTarget,
        causalState,
        horizonSessions: discreteHorizon,
        ouCtx,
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
    sigmaYzBar: positive(sigmaYzBar) ?? (effAnnualVol && resolvedBars ? effAnnualVol / Math.sqrt(resolvedBars) : 0),
    slippageRate,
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

function summarizeSqrtLadder({
  rungs,
  startPrice,
  stopPrice,
  targetPrice,
  side,
  roundtripFeeRate,
  makerFeeFactor,
  riskBudget,
  sigmaYzBar,
  slippageRate,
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
  const weightSum = rungs.reduce((s, r) => s + r.makerWeight, 0)
  const weightedSqrtPrice =
    rungs.every((item) => Number.isFinite(item.sqrtPrice)) && weightSum > 0
      ? rungs.reduce((sum, item) => sum + item.makerWeight * item.sqrtPrice, 0) / weightSum
      : startPrice
  const constantRiskWeight =
    positive(riskBudget) && weightedSqrtPrice && stopPrice
      ? computeConstantRiskWeight({ riskBudget, entryPrice: weightedSqrtPrice, stopPrice, sigmaYzBar, slippageRate })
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
    makerWeights: rungs.map((r) => r.makerWeight),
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
