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
 * Bernoulli generating function B(z) = z / (exp(z) - 1) > 0 for all z in R:
 *   B(0) = 1,   B(-z) = B(z) + z,   B(z) = 1 - z/2 + z^2/12 - z^4/720 + O(z^6).
 * Governs exact Scharfetter-Gummel / Il'in exponential flux fitting on cell Péclet z = 2*xi.
 */
export function bernoulliFluxFunction(z) {
  if (!Number.isFinite(z)) return 0
  const absZ = Math.abs(z)
  if (absZ < 2e-4) {
    const z2 = z * z
    return 1 - 0.5 * z + z2 / 12 - (z2 * z2) / 720
  }
  if (z > 0) {
    if (z > 700) return 0
    const expNeg = Math.exp(-z)
    return (z * expNeg) / -Math.expm1(-z)
  }
  return -z / -Math.expm1(z)
}

/**
 * Exact log-price coordinate Ornstein-Uhlenbeck double-barrier first-passage solver.
 *
 * For y_t = ln P_t evolving under the continuous-time counterpart of Section 4.2:
 *   dy_t = [-kappa_P * (y_t - ln A) + mu_A] dt + sigma_bar dW_t
 * (equivalently by Itô's Lemma: dP_t / P_t = [-kappa_P * ln(P_t/A) + mu_A + 0.5*sigma_bar^2] dt + sigma_bar dW_t),
 * solves on uniform log-corridor [y_L, y_U] = [ln min(S, T), ln max(S, T)]:
 *   L_y u = 0.5 * sigma_bar^2 * u''(y) + mu_y(y) * u'(y) = 0,   u(ln S) = 0, u(ln T) = 1
 *   L_y m = 0.5 * sigma_bar^2 * m''(y) + mu_y(y) * m'(y) = -1,  m(ln S) = 0, m(ln T) = 0
 *
 * Properties proven in Theorem 4.4:
 * 1. Constant diffusion D_y = 0.5 * sigma_bar^2 > 0 & Bernoulli Scharfetter-Gummel M-matrix well-posedness;
 * 2. Nodal exactness (O(0) truncation error) for BOTH log-martingales (kappa_P=0, mu_A=0 => u = ln(P/S)/ln(T/S))
 *    AND price-martingales (kappa_P=0, mu_A=-0.5*sigma_bar^2 => u = (P - S)/(T - S) via exact exponential cell interpolation);
 * 3. Machine-precision (< 1e-14) mirror invariance under reciprocal involution J(P) = P0^2 / P (y -> 2*ln P0 - y).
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
  const yL = Math.log(L)
  const yU = Math.log(U)
  const dy = (yU - yL) / G
  const yAnchor = Math.log(anchorPrice)
  const sigmaBar = sigmaAnnual / Math.sqrt(barsPerYear)
  const diffY = 0.5 * sigmaBar * sigmaBar
  const invDy2 = 1 / (dy * dy)

  const alpha = new Float64Array(G + 1)
  const beta = new Float64Array(G + 1)
  const gamma = new Float64Array(G + 1)

  for (let i = 1; i < G; i += 1) {
    const y = yL + i * dy
    const muY = -kappaP * (y - yAnchor) + muA
    const z = (muY * dy) / diffY
    const a = diffY * invDy2 * bernoulliFluxFunction(z)
    const g = diffY * invDy2 * bernoulliFluxFunction(-z)
    if (!(a > 0) || !(g > 0) || !Number.isFinite(a) || !Number.isFinite(g)) {
      return invalidPassage(side, 'ill-conditioned-peclet-underflow')
    }
    alpha[i] = a
    gamma[i] = g
    beta[i] = a + g
  }

  const uLeft = side === 'buy' ? 0 : 1
  const uRight = side === 'buy' ? 1 : 0

  // O(G) cancellation-free M-matrix Thomas algorithm (q[i] = 1 + cPrime[i])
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

  // Local exponential scale-function interpolation on [y_k, y_{k+1}] preserves exactness off-node too!
  const ySpot = Math.log(spotPrice)
  const rawIdx = Math.floor((ySpot - yL) / dy)
  const k = Math.max(0, Math.min(G - 1, rawIdx))
  const s = Math.max(0, Math.min(1, (ySpot - (yL + k * dy)) / dy))
  const yMid = yL + (k + 0.5) * dy
  const muCell = -kappaP * (yMid - yAnchor) + muA
  const zCell = (muCell * dy) / diffY
  const wScale = Math.abs(zCell) < 1e-6 ? s : Math.expm1(-zCell * s) / Math.expm1(-zCell)
  const uInterp = (1 - wScale) * u[k] + wScale * u[k + 1]
  const uTargetProb = Math.min(1, Math.max(0, uInterp))
  const stopProb = 1 - uTargetProb
  const expectedBars = Math.max(0, (1 - s) * m[k] + s * m[k + 1])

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
    coordinate: 'log-price',
    residualMax,
    residualU,
    residualM,
    relativeResidualM,
  }
}
