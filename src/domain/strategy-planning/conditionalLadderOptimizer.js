import { solveOuBarrierPassage } from '../formulas/ouBarrierPassage.js'

const DEFAULT_FEE_RATE = 0.001
const DEFAULT_TOXIC_THRESHOLD = 0.0005

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value))
}

function fallbackOuProb({ spot, anchor, stop, target, side, kappaP, muA, sigmaBar }) {
  const mid = 0.5 * (spot + target)
  const drift = kappaP * (anchor - mid) + muA * mid
  const favorableDrift = side === 'buy' ? drift > 0 : drift < 0
  const span = Math.abs(target - stop)
  if (!(span > 0)) return 0
  const distFromStop = Math.abs(spot - stop) / span
  if (sigmaBar <= 0) return favorableDrift ? clamp01(distFromStop) : 0
  return favorableDrift ? clamp01(distFromStop) : clamp01(distFromStop * 0.5)
}

function solveTouchBeforeTarget({
  spot,
  rungPrice,
  target,
  anchor,
  side,
  kappaP,
  muA,
  sigmaAnnual,
  barsPerYear,
  sigmaBar,
}) {
  const tol = Math.max(spot, 1) * 1e-9
  if (side === 'buy') {
    if (rungPrice >= spot - tol) return 1
    if (!(rungPrice < spot && spot < target)) return 0
    // Probability of hitting lower rungPrice before upper targetPrice
    const ou = solveOuBarrierPassage({
      spotPrice: spot,
      anchorPrice: anchor,
      stopPrice: target,
      targetPrice: rungPrice,
      side: 'sell',
      kappaP,
      muA,
      sigmaAnnual,
      barsPerYear,
    })
    if (ou.valid && ou.residualU < 1e-8 && ou.relativeResidualM < 1e-8) {
      return clamp01(ou.uTargetProb)
    }
    return fallbackOuProb({ spot, anchor, stop: target, target: rungPrice, side: 'sell', kappaP, muA, sigmaBar })
  }

  if (rungPrice <= spot + tol) return 1
  if (!(target < spot && spot < rungPrice)) return 0
  // Probability of hitting upper rungPrice before lower targetPrice
  const ou = solveOuBarrierPassage({
    spotPrice: spot,
    anchorPrice: anchor,
    stopPrice: target,
    targetPrice: rungPrice,
    side: 'buy',
    kappaP,
    muA,
    sigmaAnnual,
    barsPerYear,
  })
  if (ou.valid && ou.residualU < 1e-8 && ou.relativeResidualM < 1e-8) {
    return clamp01(ou.uTargetProb)
  }
  return fallbackOuProb({ spot, anchor, stop: target, target: rungPrice, side: 'buy', kappaP, muA, sigmaBar })
}

function solveWinAfterFill({ rungPrice, target, stop, anchor, side, kappaP, muA, sigmaAnnual, barsPerYear, sigmaBar }) {
  const ou = solveOuBarrierPassage({
    spotPrice: rungPrice,
    anchorPrice: anchor,
    stopPrice: stop,
    targetPrice: target,
    side,
    kappaP,
    muA,
    sigmaAnnual,
    barsPerYear,
  })
  if (ou.valid && ou.residualU < 1e-8 && ou.relativeResidualM < 1e-8) {
    return clamp01(ou.uTargetProb)
  }
  return fallbackOuProb({ spot: rungPrice, anchor, stop, target, side, kappaP, muA, sigmaBar })
}

/**
 * R4.1 Path-Conditioned Optimal Maker Ladder Weights:
 * Eliminates fixed [0.25, 0.35, 0.40] winner's curse by computing each rung's
 * OU touch probability p_fill,j, post-fill win probability u(P_j) modulated by
 * mirror-symmetric Funding-Memory toxic flow penalty q_{win|j}, and net marginal
 * expectation e_j. Rungs with e_j <= 0 are automatically zeroed (blocked: true).
 */
export function optimizeConditionalLadderWeights({
  side = 'buy',
  spotPrice,
  rungs = [],
  targetPrice,
  stopPrice,
  anchorPrice = null,
  kappaP = 0.05,
  muA = 0,
  sigmaAnnual,
  barsPerYear,
  fundingRate = 0,
  feeRate = DEFAULT_FEE_RATE,
  slippageRate = 0,
  toxicThreshold = DEFAULT_TOXIC_THRESHOLD,
} = {}) {
  const safeSide = side === 'sell' ? 'sell' : 'buy'
  const spot = positive(spotPrice)
  const target = positive(targetPrice)
  const stop = positive(stopPrice)
  const safeSigma = positive(sigmaAnnual)
  const safeBars = positive(barsPerYear)
  const rawRungs = Array.isArray(rungs) ? rungs : []

  if (!spot || !target || !stop || !safeSigma || !safeBars || rawRungs.length === 0) {
    return {
      weights: rawRungs.map(() => 0),
      normalizedWeights: rawRungs.map(() => 0),
      rungMetrics: rawRungs.map((r) => ({
        price: positive(r?.limitPrice ?? r?.price ?? r) ?? 0,
        fillProb: 0,
        conditionalWinProb: 0,
        netMarginalExpectation: 0,
        riskAdjustedScore: 0,
        weight: 0,
        blocked: true,
      })),
      allBlocked: true,
      fallbackMode: 'blocked',
    }
  }

  const validOrdering = safeSide === 'buy' ? stop < target : target < stop
  if (!validOrdering) {
    return {
      weights: rawRungs.map(() => 0),
      normalizedWeights: rawRungs.map(() => 0),
      rungMetrics: rawRungs.map((r) => ({
        price: positive(r?.limitPrice ?? r?.price ?? r) ?? 0,
        fillProb: 0,
        conditionalWinProb: 0,
        netMarginalExpectation: 0,
        riskAdjustedScore: 0,
        weight: 0,
        blocked: true,
      })),
      allBlocked: true,
      fallbackMode: 'blocked',
    }
  }

  const resolvedAnchor = positive(anchorPrice) ?? target
  const safeKappa = Number.isFinite(kappaP) && kappaP >= 0 ? kappaP : 0.05
  const safeMuA = Number.isFinite(muA) ? muA : 0
  const safeFee = Number.isFinite(feeRate) && feeRate >= 0 ? feeRate : DEFAULT_FEE_RATE
  const safeSlip = Number.isFinite(slippageRate) && slippageRate >= 0 ? slippageRate : 0
  const safeFunding = Number.isFinite(fundingRate) ? fundingRate : 0
  const safeToxicThresh =
    Number.isFinite(toxicThreshold) && toxicThreshold > 0 ? toxicThreshold : DEFAULT_TOXIC_THRESHOLD
  const sigmaBar = safeSigma / Math.sqrt(safeBars)

  // Mirror-symmetric crowding sign: long dip buyers suffer when fundingRate > 0;
  // short fade sellers suffer when fundingRate < 0.
  const signedCrowding = safeSide === 'buy' ? safeFunding : -safeFunding
  const crowdingExcess = signedCrowding > safeToxicThresh ? (signedCrowding - safeToxicThresh) / safeToxicThresh : 0
  const stopSpan = Math.max(Math.abs(spot - stop), spot * 1e-6)

  const metrics = rawRungs.map((rung) => {
    const price = positive(rung?.limitPrice ?? rung?.price ?? rung)
    const insideCorridor =
      price !== null && (safeSide === 'buy' ? stop < price && price < target : target < price && price < stop)
    if (!insideCorridor) {
      return {
        price: price ?? 0,
        fillProb: 0,
        conditionalWinProb: 0,
        netMarginalExpectation: -1,
        riskAdjustedScore: 0,
        weight: 0,
        blocked: true,
      }
    }

    const fillProb = solveTouchBeforeTarget({
      spot,
      rungPrice: price,
      target,
      anchor: resolvedAnchor,
      side: safeSide,
      kappaP: safeKappa,
      muA: safeMuA,
      sigmaAnnual: safeSigma,
      barsPerYear: safeBars,
      sigmaBar,
    })

    const uWin = solveWinAfterFill({
      rungPrice: price,
      target,
      stop,
      anchor: resolvedAnchor,
      side: safeSide,
      kappaP: safeKappa,
      muA: safeMuA,
      sigmaAnnual: safeSigma,
      barsPerYear: safeBars,
      sigmaBar,
    })

    const depthFrac = clamp01(Math.abs(spot - price) / stopSpan)
    const toxicFactor = crowdingExcess > 0 ? Math.exp(-0.35 * crowdingExcess * (0.1 + depthFrac * depthFrac)) : 1
    const conditionalWinProb = clamp01(uWin * toxicFactor)

    const grossReward = Math.abs(target - price) / price
    const grossLoss = Math.abs(price - stop) / price
    const rNet = Math.max(0, grossReward - safeFee)
    const lNet = grossLoss + safeFee + 2 * safeSlip
    const netMarginalExpectation = fillProb * (conditionalWinProb * rNet - (1 - conditionalWinProb) * lNet)

    const blocked = !(netMarginalExpectation > 0)
    const sigmaJ = Math.max(lNet, sigmaBar, 1e-6)
    const riskAdjustedScore = blocked ? 0 : netMarginalExpectation / sigmaJ

    return {
      price,
      fillProb,
      conditionalWinProb,
      netMarginalExpectation,
      riskAdjustedScore,
      weight: 0,
      blocked,
    }
  })

  const totalScore = metrics.reduce((sum, item) => sum + item.riskAdjustedScore, 0)
  const allBlocked = !(totalScore > 0)
  const weights = metrics.map((item) => (allBlocked ? 0 : item.riskAdjustedScore / totalScore))
  metrics.forEach((item, idx) => {
    item.weight = weights[idx]
  })

  const fallbackMode = !allBlocked
    ? 'conditional-ladder'
    : safeKappa <= 0 || crowdingExcess >= 1
      ? 'blocked'
      : 'right-side-confirmation'

  return {
    weights,
    normalizedWeights: [...weights],
    rungMetrics: metrics,
    allBlocked,
    fallbackMode,
  }
}

export function inferLadderOuParams({
  signal,
  causalState,
  sigmaAnnual,
  barsPerYear,
  anchorPrice,
  kappaP,
  muA,
  targetPrice,
} = {}) {
  const comp = causalState?.dynamics?.components?.[0]
  const resolvedBars = positive(barsPerYear) ?? positive(signal?.barsPerYear) ?? 365
  const stateSigmaBar = positive(comp?.variancePerSession) ? Math.sqrt(comp.variancePerSession) : null
  const sigSigmaBar = positive(signal?.sigmaYzBar) ?? positive(signal?.atr)
  const resolvedAnnualVol =
    positive(sigmaAnnual) ??
    positive(signal?.annualVol) ??
    (stateSigmaBar
      ? stateSigmaBar * Math.sqrt(resolvedBars)
      : sigSigmaBar
        ? sigSigmaBar * Math.sqrt(resolvedBars)
        : 0.45)
  const resolvedKappa =
    Number.isFinite(kappaP) && kappaP >= 0
      ? kappaP
      : Number.isFinite(signal?.kappaP) && signal.kappaP >= 0
        ? signal.kappaP
        : positive(signal?.halfLifeBars)
          ? Math.LN2 / signal.halfLifeBars
          : Number.isFinite(comp?.reversionRate)
            ? comp.reversionRate
            : 0.05
  const resolvedAnchor =
    positive(anchorPrice) ??
    positive(signal?.anchorPrice) ??
    (positive(causalState?.equilibrium?.logPrice) ? Math.exp(causalState.equilibrium.logPrice) : null) ??
    positive(targetPrice)
  return {
    sigmaAnnual: resolvedAnnualVol,
    barsPerYear: resolvedBars,
    kappaP: resolvedKappa,
    muA: Number.isFinite(muA) ? muA : Number.isFinite(signal?.muA) ? signal.muA : 0,
    anchorPrice: resolvedAnchor,
    sigmaYzBar: sigSigmaBar ?? resolvedAnnualVol / Math.sqrt(resolvedBars),
  }
}
