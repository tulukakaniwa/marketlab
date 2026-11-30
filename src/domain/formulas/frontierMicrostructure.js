import { gaussianDeadbandAttenuation } from './exactConvexityBleed.js'

/**
 * Pure closed-form frontier 2025-2026 microstructure operators:
 * 1. Exact single-bar Gaussian no-arbitrage deadband attenuated curvature bleed Psi(eta)
 * 2. Cartea-Drissi-Monga cube-root impulse-control hysteresis buffer
 * 3. Funding-memory adverse-selection sqrt(P) ladder skew
 */

/**
 * Friction-deadzone attenuated single-bar curvature bleed:
 *   eta = f_arb / max(sigma_bar, epsilon)
 *   Psi(eta) = E[(|X| - eta)_+^2] = 2 * [(1 + eta^2) * (1 - Phi(eta)) - eta * phi(eta)]
 *   LVR_eff = LVR_0 * Psi(eta)
 */
export function frictionAdjustedCurvatureBleed({ curvatureBleed, sigmaBar, arbFriction = 0, epsilon = 1e-8 } = {}) {
  if (![curvatureBleed, sigmaBar, arbFriction, epsilon].every(Number.isFinite)) return null
  if (curvatureBleed < 0 || sigmaBar < 0 || arbFriction < 0 || epsilon <= 0) return null

  const deadzoneRatio = arbFriction === 0 ? 0 : sigmaBar > 0 ? arbFriction / Math.max(sigmaBar, epsilon) : Infinity
  const attenuationFactor = arbFriction === 0 ? 1 : sigmaBar > 0 ? gaussianDeadbandAttenuation(deadzoneRatio) : 0
  const effectiveBleed = curvatureBleed * attenuationFactor

  return {
    rawBleed: curvatureBleed,
    effectiveBleed,
    deadzoneRatio,
    attenuationFactor,
    arbFriction,
    sigmaBar,
  }
}

/**
 * Cube-root impulse-control rebalance hysteresis buffer:
 *   gamma_norm = P^2 * |V''(P)| / V_ref
 *   delta_hyst = (3 * c_rebal / (2 * max(gamma_norm, epsilon)))^(1/3)
 */
export function impulseRebalanceBuffer({
  price,
  curvature,
  referenceValue = null,
  rebalanceCost = 0,
  epsilon = 1e-8,
} = {}) {
  if (![price, curvature, rebalanceCost, epsilon].every(Number.isFinite)) return null
  if (price <= 0 || rebalanceCost < 0 || epsilon <= 0) return null

  const resolvedRef = referenceValue === null || referenceValue === undefined ? price : referenceValue
  if (!Number.isFinite(resolvedRef) || resolvedRef <= 0) return null

  const absCurvature = Math.abs(curvature)
  const gammaNorm = (price * price * absCurvature) / resolvedRef
  const effectiveGamma = Math.max(gammaNorm, epsilon)
  const hysteresisBuffer = rebalanceCost === 0 ? 0 : Math.cbrt((3 * rebalanceCost) / (2 * effectiveGamma))

  return {
    price,
    absCurvature,
    referenceValue: resolvedRef,
    gammaNorm,
    effectiveGamma,
    rebalanceCost,
    hysteresisBuffer,
  }
}

/**
 * Funding-memory adverse-selection sqrt(P)-space ladder skew:
 * When fundingCrowding > 0, shifts buy rungs monotonically deeper toward sqrt(stopPrice)
 * while preserving strict stopPrice < rung_n < ... < rung_1 < markPrice and equal Delta sqrt(P) spacing.
 */
export function fundingCrowdingLadderSkew({
  markPrice,
  stopPrice,
  rungs,
  fundingCrowding = 0,
  crowdingScale = 0.001,
  maxSkew = 0.5,
} = {}) {
  if (![markPrice, stopPrice, crowdingScale, maxSkew].every(Number.isFinite)) return null
  if (markPrice <= 0 || stopPrice <= 0 || !(stopPrice < markPrice)) return null
  if (crowdingScale <= 0 || maxSkew <= 0 || maxSkew >= 1) return null

  const resolvedCrowding = fundingCrowding === null || fundingCrowding === undefined ? 0 : fundingCrowding
  if (!Number.isFinite(resolvedCrowding)) return null
  if (!Array.isArray(rungs) || rungs.length === 0) return null

  for (let i = 0; i < rungs.length; i += 1) {
    const px = rungs[i]?.limitPrice
    if (!Number.isFinite(px) || px <= stopPrice || px > markPrice) return null
    if (i > 0 && !(rungs[i - 1].limitPrice > px)) return null
  }

  const skewFraction = resolvedCrowding <= 0 ? 0 : maxSkew * -Math.expm1(-resolvedCrowding / crowdingScale)
  const sqrtStop = Math.sqrt(stopPrice)
  const capBelowMark = markPrice * (1 - Number.EPSILON)

  return {
    markPrice,
    stopPrice,
    fundingCrowding: resolvedCrowding,
    crowdingScale,
    maxSkew,
    skewFraction,
    rungs: rungs.map((rung) => {
      if (skewFraction === 0) {
        return {
          ...rung,
          limitPrice: rung.limitPrice,
          unskewedLimitPrice: rung.limitPrice,
        }
      }
      const sqrtPrime = sqrtStop + (1 - skewFraction) * (Math.sqrt(rung.limitPrice) - sqrtStop)
      const rawPrice = sqrtPrime * sqrtPrime
      const bounded = Math.min(rawPrice, rung.limitPrice === markPrice ? capBelowMark : rung.limitPrice)
      return {
        ...rung,
        limitPrice: bounded >= markPrice ? Math.min(bounded, capBelowMark) : bounded,
        unskewedLimitPrice: rung.limitPrice,
      }
    }),
  }
}
