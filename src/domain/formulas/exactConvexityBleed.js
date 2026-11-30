const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI)
const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI)

function normalPdf(x) {
  return INV_SQRT_2PI * Math.exp(-0.5 * x * x)
}

/**
 * Exact standard normal survival 1 - Phi(x) to ~1e-15 double precision:
 * - For 0 <= x < 1.5: convergent Kummer power series erf(x/sqrt(2)) = sqrt(2/pi) * exp(-x^2/2) * sum x^{2k+1} / (2k+1)!!
 * - For x >= 1.5: Laplace continued fraction M(x) = 1 / (x + 1 / (x + 2 / (x + 3 / ...)))
 */
function exactNormalSurvival(x) {
  if (x <= 0) return 0.5
  if (x < 1.5) {
    const x2 = x * x
    let term = x
    let sum = x
    for (let k = 1; k <= 28; k += 1) {
      term *= x2 / (2 * k + 1)
      sum += term
      if (term < 1e-16 * sum) break
    }
    return Math.max(0, 0.5 * (1 - SQRT_2_OVER_PI * Math.exp(-0.5 * x2) * sum))
  }
  let cf = 0
  for (let k = 40; k >= 1; k -= 1) {
    cf = k / (x + cf)
  }
  return normalPdf(x) / (x + cf)
}

/**
 * Exact cancellation-free closed-form proportional fee deadband attenuation factor:
 * For Z = sigma_diff * X (X ~ N(0, 1)) and dimensionless fee-to-vol ratio eta = f / sigma_diff >= 0,
 *   Psi(eta) = E[(|X| - eta)_+^2] = 2 * [(1 + eta^2) * (1 - Phi(eta)) - eta * phi(eta)] in (0, 1].
 * For eta >= 1.5, two exact steps of Laplace's continued fraction eliminate ALL subtractive cancellation:
 *   (1 + eta^2) * M(eta) - eta === R_2(eta) / [eta * (eta + R_2(eta)) + 1],   R_2(eta) = 2 / (eta + 3 / (eta + 4 / ...)) > 0,
 * achieving < 1e-14 relative accuracy across all eta in [0, +inf).
 */
export function gaussianDeadbandAttenuation(eta) {
  if (!Number.isFinite(eta) || eta <= 0) return 1
  if (eta < 1.5) {
    const tail = exactNormalSurvival(eta)
    const val = 2 * ((1 + eta * eta) * tail - eta * normalPdf(eta))
    return Math.max(0, Math.min(1, val))
  }
  if (eta > 38) return 0
  let r2 = 0
  for (let k = 48; k >= 3; k -= 1) {
    r2 = k / (eta + r2)
  }
  r2 = 2 / (eta + r2)
  const val = (2 * normalPdf(eta) * r2) / (eta * (eta + r2) + 1)
  return Math.max(0, Math.min(1, val))
}

export function concentratedLpValue(price, C, r) {
  if (![price, C, r].every(Number.isFinite) || price <= 0 || C <= 0 || r <= 1) return null
  const low = C / r
  const high = C * r
  if (price <= low) return price
  if (price >= high) return C
  return (2 * Math.sqrt(price * C * r) - price - C) / (r - 1)
}

export function concentratedLpDerivative(price, C, r) {
  if (![price, C, r].every(Number.isFinite) || price <= 0 || C <= 0 || r <= 1) return null
  const low = C / r
  const high = C * r
  if (price <= low) return 1
  if (price >= high) return 0
  return (Math.sqrt((C * r) / price) - 1) / (r - 1)
}

export function concentratedLpCurvature(price, C, r) {
  if (![price, C, r].every(Number.isFinite) || price <= 0 || C <= 0 || r <= 1) return null
  const low = C / r
  const high = C * r
  const eps = Math.max(price, 1) * 1e-12
  if (price < low - eps || price > high + eps) return 0
  return -Math.sqrt(C * r) / (2 * (r - 1) * Math.pow(price, 1.5))
}

export function exactBregmanLoss({ price, nextPrice, C, r } = {}) {
  if (![price, nextPrice, C, r].every(Number.isFinite)) return null
  if (price <= 0 || nextPrice <= 0 || C <= 0 || r <= 1) return null
  const v0 = concentratedLpValue(price, C, r)
  const dv0 = concentratedLpDerivative(price, C, r)
  const v1 = concentratedLpValue(nextPrice, C, r)
  if (![v0, dv0, v1].every(Number.isFinite)) return null
  return Math.max(0, v0 + dv0 * (nextPrice - price) - v1)
}

export function computeExactConvexityBleed({
  price,
  nextPrice = null,
  sigmaDiffBar = 0,
  sigmaJumpBar = 0,
  feeRate = 0,
  C,
  r,
} = {}) {
  if (![price, C, r, sigmaDiffBar, sigmaJumpBar, feeRate].every(Number.isFinite)) return null
  if (price <= 0 || C <= 0 || r <= 1 || sigmaDiffBar < 0 || sigmaJumpBar < 0 || feeRate < 0) return null
  const hasNext = nextPrice !== null && nextPrice !== undefined
  if (hasNext && (!Number.isFinite(nextPrice) || nextPrice <= 0)) return null

  const low = C / r
  const high = C * r
  const deadbandEta = sigmaDiffBar > 0 ? feeRate / sigmaDiffBar : feeRate > 0 ? Infinity : 0
  const fukasawaDamping = sigmaDiffBar > 0 ? gaussianDeadbandAttenuation(deadbandEta) : feeRate > 0 ? 0 : 1
  const curvature = concentratedLpCurvature(price, C, r)
  const diffusionBleed = 0.5 * Math.abs(curvature) * price * price * sigmaDiffBar * sigmaDiffBar * fukasawaDamping

  const bregmanLoss = hasNext ? exactBregmanLoss({ price, nextPrice, C, r }) : 0
  const crossedBoundary = hasNext && (price <= low !== nextPrice <= low || price >= high !== nextPrice >= high)
  const logJump = hasNext ? Math.abs(Math.log(nextPrice / price)) : 0
  const tailJump = hasNext && logJump > Math.max(2.5 * sigmaDiffBar, feeRate + 2 * sigmaDiffBar)
  const jumpTriggered = Boolean(crossedBoundary || tailJump || sigmaJumpBar > 0)

  const expectedJumpBleed =
    sigmaJumpBar > 0
      ? 0.5 *
        (exactBregmanLoss({ price, nextPrice: price * Math.exp(sigmaJumpBar), C, r }) +
          exactBregmanLoss({ price, nextPrice: price * Math.exp(-sigmaJumpBar), C, r }))
      : 0
  const exAnteBleed = diffusionBleed + expectedJumpBleed
  const realizedJumpBleed = crossedBoundary || tailJump ? bregmanLoss : 0
  const jumpBleed = Math.max(expectedJumpBleed, realizedJumpBleed)
  const totalBleed = diffusionBleed + jumpBleed

  return {
    totalBleed,
    exAnteBleed,
    exPostBleed: hasNext ? bregmanLoss : null,
    diffusionBleed,
    expectedJumpBleed,
    realizedJumpBleed,
    jumpBleed,
    bregmanLoss,
    deadbandEta: Number.isFinite(deadbandEta) ? deadbandEta : null,
    fukasawaDamping,
    jumpTriggered,
  }
}
