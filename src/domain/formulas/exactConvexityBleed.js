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
  const fukasawaDamping = sigmaDiffBar > 0 ? Math.exp(-feeRate / Math.max(sigmaDiffBar, 1e-8)) : feeRate > 0 ? 0 : 1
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
  const realizedJumpBleed = crossedBoundary || tailJump ? bregmanLoss : 0
  const jumpBleed = Math.max(expectedJumpBleed, realizedJumpBleed)
  const totalBleed = diffusionBleed + jumpBleed

  return {
    totalBleed,
    diffusionBleed,
    jumpBleed,
    bregmanLoss,
    fukasawaDamping,
    jumpTriggered,
  }
}
