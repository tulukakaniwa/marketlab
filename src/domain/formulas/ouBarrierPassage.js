function invalidPassage(side, reason) {
  return {
    valid: false,
    side,
    uTargetProb: null,
    stopProb: null,
    expectedBars: null,
    gridSize: 0,
    residualMax: null,
    residualU: null,
    residualM: null,
    relativeResidualM: null,
    reason,
  }
}

/**
 * Unified Ornstein-Uhlenbeck double-barrier first-passage solver via
 * cancellation-free Scharfetter-Gummel / Il'in exponential fitting and
 * O(G) Thomas tridiagonal factorization.
 *
 * Solves on [min(stop, target), max(stop, target)]:
 *   L u = 0  (probability of hitting target before stop)
 *   L m = -1 (expected bars to hit either barrier)
 */
export function solveOuBarrierPassage({
  spotPrice,
  anchorPrice,
  stopPrice,
  targetPrice,
  side = 'buy',
  kappaP = 0,
  muA = 0,
  sigmaAnnual,
  barsPerYear,
  gridSize = 160,
} = {}) {
  if (side !== 'buy' && side !== 'sell') {
    return invalidPassage(side, 'invalid-side')
  }
  if (![spotPrice, anchorPrice, stopPrice, targetPrice, kappaP, muA, sigmaAnnual, barsPerYear].every(Number.isFinite)) {
    return invalidPassage(side, 'non-finite-input')
  }
  if (
    spotPrice <= 0 ||
    anchorPrice <= 0 ||
    stopPrice <= 0 ||
    targetPrice <= 0 ||
    sigmaAnnual <= 0 ||
    barsPerYear <= 0
  ) {
    return invalidPassage(side, 'non-positive-input')
  }
  if (kappaP < 0) {
    return invalidPassage(side, 'negative-kappa-p')
  }

  const validOrdering = side === 'buy' ? stopPrice < targetPrice : targetPrice < stopPrice
  if (!validOrdering) {
    return invalidPassage(side, 'invalid-barrier-ordering')
  }

  const atStop = side === 'buy' ? spotPrice <= stopPrice : spotPrice >= stopPrice
  if (atStop) {
    return {
      valid: true,
      side,
      uTargetProb: 0,
      stopProb: 1,
      expectedBars: 0,
      gridSize: 0,
      residualMax: 0,
      residualU: 0,
      residualM: 0,
      relativeResidualM: 0,
      atBoundary: 'stop',
    }
  }

  const atTarget = side === 'buy' ? spotPrice >= targetPrice : spotPrice <= targetPrice
  if (atTarget) {
    return {
      valid: true,
      side,
      uTargetProb: 1,
      stopProb: 0,
      expectedBars: 0,
      gridSize: 0,
      residualMax: 0,
      residualU: 0,
      residualM: 0,
      relativeResidualM: 0,
      atBoundary: 'target',
    }
  }

  const G = Math.max(16, Math.min(1000, Math.floor(Number.isFinite(gridSize) ? gridSize : 160)))
  const L = Math.min(stopPrice, targetPrice)
  const U = Math.max(stopPrice, targetPrice)
  const dP = (U - L) / G
  const sigmaBar = sigmaAnnual / Math.sqrt(barsPerYear)

  const alpha = new Float64Array(G + 1)
  const beta = new Float64Array(G + 1)
  const gamma = new Float64Array(G + 1)

  for (let i = 1; i < G; i += 1) {
    const P = L + i * dP
    const mu = kappaP * (anchorPrice - P) + muA * P
    const sigma = sigmaBar * P
    const diff = 0.5 * sigma * sigma
    const xi = (mu * dP) / (sigma * sigma)
    const absXi = Math.abs(xi)

    let a
    let g
    if (absXi < 1e-4) {
      const dEff = diff * (1 + (xi * xi) / 3 - Math.pow(xi, 4) / 45)
      a = dEff / (dP * dP) - mu / (2 * dP)
      g = dEff / (dP * dP) + mu / (2 * dP)
    } else {
      const expNeg = Math.exp(-2 * absXi)
      const denom = -Math.expm1(-2 * absXi)
      const s = Math.abs(mu) / (dP * denom)
      if (mu >= 0) {
        g = s
        a = s * expNeg
      } else {
        a = s
        g = s * expNeg
      }
    }
    alpha[i] = a
    gamma[i] = g
    beta[i] = a + g
  }

  const uLeft = side === 'buy' ? 0 : 1
  const uRight = side === 'buy' ? 1 : 0

  // O(G) cancellation-free M-matrix Thomas algorithm (q[i] = 1 + cPrime[i])
  // solving both u (hitting prob) and m (expected duration) simultaneously
  const q = new Float64Array(G)
  const cPrime = new Float64Array(G)
  const dU = new Float64Array(G)
  const dM = new Float64Array(G)

  for (let i = 1; i < G; i += 1) {
    const rhsU = (i === 1 ? alpha[1] * uLeft : 0) + (i === G - 1 ? gamma[G - 1] * uRight : 0)
    const rhsM = 1

    if (i === 1) {
      const denom = alpha[1] + gamma[1]
      if (!(denom > 0) || !Number.isFinite(denom)) {
        return invalidPassage(side, 'ill-conditioned-solver')
      }
      q[1] = alpha[1] / denom
      cPrime[1] = i < G - 1 ? -gamma[1] / denom : 0
      dU[1] = rhsU / denom
      dM[1] = rhsM / denom
    } else {
      const denom = gamma[i] + alpha[i] * q[i - 1]
      if (!(denom > 0) || !Number.isFinite(denom)) {
        return invalidPassage(side, 'ill-conditioned-escape-underflow')
      }
      q[i] = (alpha[i] * q[i - 1]) / denom
      cPrime[i] = i < G - 1 ? -gamma[i] / denom : 0
      dU[i] = (rhsU + alpha[i] * dU[i - 1]) / denom
      dM[i] = (rhsM + alpha[i] * dM[i - 1]) / denom
    }

    if (!Number.isFinite(dM[i]) || !Number.isFinite(dU[i])) {
      return invalidPassage(side, 'ill-conditioned-escape-overflow')
    }
  }

  const u = new Float64Array(G + 1)
  const m = new Float64Array(G + 1)
  u[0] = uLeft
  u[G] = uRight
  m[0] = 0
  m[G] = 0

  u[G - 1] = dU[G - 1]
  m[G - 1] = dM[G - 1]
  for (let i = G - 2; i >= 1; i -= 1) {
    u[i] = dU[i] - cPrime[i] * u[i + 1]
    m[i] = dM[i] - cPrime[i] * m[i + 1]
  }

  let residualU = 0
  let residualM = 0
  let maxM = 0
  for (let i = 1; i < G; i += 1) {
    const resU = Math.abs(-alpha[i] * u[i - 1] + beta[i] * u[i] - gamma[i] * u[i + 1])
    const resM = Math.abs(-alpha[i] * m[i - 1] + beta[i] * m[i] - gamma[i] * m[i + 1] - 1)
    if (!Number.isFinite(resU) || !Number.isFinite(resM) || !Number.isFinite(u[i]) || !Number.isFinite(m[i])) {
      return invalidPassage(side, 'ill-conditioned-solver')
    }
    if (resU > residualU) residualU = resU
    if (resM > residualM) residualM = resM
    if (Math.abs(m[i]) > maxM) maxM = Math.abs(m[i])
  }

  const relativeResidualM = residualM / Math.max(1, maxM)
  const residualMax = Math.max(residualU, residualM)

  const rawIdx = Math.floor((spotPrice - L) / dP)
  const k = Math.max(0, Math.min(G - 1, rawIdx))
  const w = Math.max(0, Math.min(1, (spotPrice - (L + k * dP)) / dP))
  const uInterp = (1 - w) * u[k] + w * u[k + 1]
  const uTargetProb = Math.min(1, Math.max(0, uInterp))
  const stopProb = 1 - uTargetProb
  const expectedBars = Math.max(0, (1 - w) * m[k] + w * m[k + 1])

  if (
    ![uTargetProb, stopProb, expectedBars, residualMax, residualU, residualM, relativeResidualM].every(
      Number.isFinite,
    ) ||
    residualU >= 1e-8 ||
    relativeResidualM >= 1e-8
  ) {
    return invalidPassage(side, 'ill-conditioned-solver')
  }

  return {
    valid: true,
    side,
    uTargetProb,
    stopProb,
    expectedBars,
    gridSize: G,
    residualMax,
    residualU,
    residualM,
    relativeResidualM,
  }
}
