import { solveOuBarrierPassage } from '../formulas/ouBarrierPassage.js'
import { buildNestedStoppingDistribution, solveConicSharpeKkt } from './ladderConicKktSolver.js'

const DEFAULT_FEE_RATE = 0.001
const DEFAULT_TOXIC_THRESHOLD = 0.0005
const DIAGONAL_RISK_RIDGE = 0.25

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value))
}

function fallbackOuProb({ spot, anchor, stop, target, side, kappaP, muA, sigmaBar }) {
  // If kappaP >= 1 (violating discrete non-oscillatory admissibility) or solver rejected ill-conditioned Peclet,
  // apply conservative 0.5x log-distance fallback rather than inflating favorable drift without barrier solution.
  const span = Math.abs(Math.log(target / stop))
  if (!(span > 0)) return 0
  const distFromStop = Math.abs(Math.log(spot / stop)) / span
  if (kappaP >= 1) return clamp01(distFromStop * 0.5)
  const yMid = 0.5 * (Math.log(spot) + Math.log(target))
  const drift = -kappaP * (yMid - Math.log(anchor)) + muA
  const favorableDrift = side === 'buy' ? drift > 0 : drift < 0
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

function blockedResponse(rawRungs) {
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
    covarianceMatrix: [],
    kktResidual: 0,
    portfolioSharpe: 0,
    allBlocked: true,
    fallbackMode: 'blocked',
  }
}

/**
 * R4.1 Path-Conditioned Optimal Maker Ladder Weights via Strong Markov Nested Covariance & Exact Conic KKT:
 * 1. Computes OU first-passage fill probabilities p_j and post-fill win probabilities u(P_j) on log-price coordinates;
 * 2. Constructs the exact (2d + 1)-state nested stopping partition covariance Sigma >= 0;
 * 3. Prunes negative-expectation rungs (e_j <= 0 => w_j* = 0) and solves the strictly convex conic QP
 *    min_{z >= 0} 0.5 * z^T Sigma_reg z - e^T z for the unique global Sharpe-maximizing simplex allocation w*.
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
    return blockedResponse(rawRungs)
  }

  const validOrdering = safeSide === 'buy' ? stop < target : target < stop
  if (!validOrdering) return blockedResponse(rawRungs)

  const resolvedAnchor = positive(anchorPrice) ?? target
  const safeKappa = Number.isFinite(kappaP) && kappaP >= 0 ? kappaP : 0.05
  const safeMuA = Number.isFinite(muA) ? muA : 0
  const safeFee = Number.isFinite(feeRate) && feeRate >= 0 ? feeRate : DEFAULT_FEE_RATE
  const safeSlip = Number.isFinite(slippageRate) && slippageRate >= 0 ? slippageRate : 0
  const safeFunding = Number.isFinite(fundingRate) ? fundingRate : 0
  const safeToxicThresh =
    Number.isFinite(toxicThreshold) && toxicThreshold > 0 ? toxicThreshold : DEFAULT_TOXIC_THRESHOLD
  const sigmaBar = safeSigma / Math.sqrt(safeBars)

  const signedCrowding = safeSide === 'buy' ? safeFunding : -safeFunding
  const crowdingExcess = signedCrowding > safeToxicThresh ? (signedCrowding - safeToxicThresh) / safeToxicThresh : 0
  const logStopSpan = Math.max(Math.abs(Math.log(spot / stop)), 1e-6)

  const metrics = rawRungs.map((rung) => ({
    price: positive(rung?.limitPrice ?? rung?.price ?? rung) ?? 0,
    fillProb: 0,
    conditionalWinProb: 0,
    netMarginalExpectation: -1,
    riskAdjustedScore: 0,
    weight: 0,
    blocked: true,
  }))

  const validEntries = []
  rawRungs.forEach((rung, origIdx) => {
    const price = positive(rung?.limitPrice ?? rung?.price ?? rung)
    const insideCorridor =
      price !== null && (safeSide === 'buy' ? stop < price && price < target : target < price && price < stop)
    if (!insideCorridor) return

    const rawFillProb = solveTouchBeforeTarget({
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
    const depthFrac = clamp01(Math.abs(Math.log(spot / price)) / logStopSpan)
    // Constitutive Assumption 5.3: Funding-crowding toxic flow hazard attenuation
    const toxicFactor = crowdingExcess > 0 ? Math.exp(-0.35 * crowdingExcess * (0.1 + depthFrac * depthFrac)) : 1
    // Log-return payoffs preserve exact J(P) = P0^2 / P reciprocal invariance
    const rNet = Math.max(0, Math.abs(Math.log(target / price)) - safeFee)
    const lNet = Math.abs(Math.log(price / stop)) + safeFee + 2 * safeSlip

    validEntries.push({
      origIdx,
      price,
      rawFillProb,
      uWin,
      toxicFactor,
      rNet,
      lNet,
    })
  })

  // Order from shallowest (closest to spot) to deepest (closest to stop)
  validEntries.sort((a, b) => (safeSide === 'buy' ? b.price - a.price : a.price - b.price))

  const dist = buildNestedStoppingDistribution(validEntries)
  const activePositions = []
  validEntries.forEach((entry, orderPos) => {
    const fillProb = dist.fillProbs[orderPos]
    const conditionalWinProb = dist.conditionalWinProbs[orderPos]
    const netMarginalExpectation = dist.means[orderPos]
    const blocked = !(netMarginalExpectation > 0)
    const diagVar = dist.covariance[orderPos][orderPos]
    const sigmaJ = Math.sqrt(Math.max(diagVar, entry.lNet * entry.lNet, sigmaBar * sigmaBar, 1e-12))

    metrics[entry.origIdx] = {
      price: entry.price,
      fillProb,
      conditionalWinProb,
      netMarginalExpectation,
      riskAdjustedScore: blocked ? 0 : netMarginalExpectation / sigmaJ,
      weight: 0,
      blocked,
    }
    if (!blocked) activePositions.push(orderPos)
  })

  let kktResidual = 0
  let portfolioSharpe = 0
  if (activePositions.length > 0) {
    const activeE = activePositions.map((pos) => dist.means[pos])
    const activeSigma = activePositions.map((rPos, rIdx) =>
      activePositions.map((cPos, cIdx) => {
        const baseCov = dist.covariance[rPos][cPos]
        if (rIdx !== cIdx) return baseCov
        const entry = validEntries[rPos]
        const floorVar = Math.max(entry.lNet * entry.lNet, sigmaBar * sigmaBar, 1e-12)
        return baseCov + DIAGONAL_RISK_RIDGE * floorVar
      }),
    )
    const solved = solveConicSharpeKkt(activeSigma, activeE)
    kktResidual = solved.kktResidual
    portfolioSharpe = solved.sharpeRatio
    activePositions.forEach((orderPos, actIdx) => {
      const origIdx = validEntries[orderPos].origIdx
      metrics[origIdx].weight = solved.weights[actIdx]
      metrics[origIdx].riskAdjustedScore = solved.z[actIdx]
    })
  }

  const weights = metrics.map((m) => m.weight)
  const totalWeight = weights.reduce((s, w) => s + w, 0)
  const allBlocked = !(totalWeight > 0)
  const fallbackMode = !allBlocked
    ? 'conditional-ladder'
    : safeKappa <= 0 || crowdingExcess >= 1
      ? 'blocked'
      : 'right-side-confirmation'

  return {
    weights,
    normalizedWeights: [...weights],
    rungMetrics: metrics,
    covarianceMatrix: dist.covariance,
    kktResidual,
    portfolioSharpe,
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
