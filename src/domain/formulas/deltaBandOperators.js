import { clamp, normalCdf, normalPdf } from './probability.js'
import { frictionAdjustedCurvatureBleed, impulseRebalanceBuffer } from './frontierMicrostructure.js'
import { resolveAnnualBarsBasis } from '../market-data/tdpy.js'

export function resolveAnnualBars({ barsPerYear, tradingDaysPerYear } = {}) {
  return resolveAnnualBarsBasis({ barsPerYear, tradingDaysPerYear }).barsPerYear
}

/**
 * Second derivative V''(P) of the concentrated-liquidity / GetDelta value curve
 * V(P) = (2*sqrt(P*K*r) - P - K) / (r - 1) on P in [K/r, K*r] with r > 1.
 *
 * Inside the active range:
 *   V''(P) = -sqrt(K * r) / (2 * (r - 1) * P^(3/2)) < 0
 * Outside (K/r, K*r), V(P) is linear (slope 1 below, slope 0 above), so V''(P) = 0.
 */
export function getDeltaBandCurvature({ price, cost, ratio }) {
  if (![price, cost, ratio].every(Number.isFinite)) return null
  if (price <= 0 || cost <= 0 || ratio <= 1) return null
  const low = cost / ratio
  const high = cost * ratio
  const eps = Math.max(price, 1) * 1e-12
  if (price < low - eps || price > high + eps) return 0
  return -Math.sqrt(cost * ratio) / (2 * (ratio - 1) * Math.pow(price, 1.5))
}

/**
 * Single-bar negative convexity bleed rate from concentrated-liquidity / GetDelta curvature:
 *   bleedPerBar = 0.5 * |V''(P)| * P^2 * sigma_bar^2
 *   bleedRatePerBar = bleedPerBar / P
 */
export function getDeltaBandCurvatureBleed({
  price,
  cost,
  ratio,
  barVol = null,
  annualVol = null,
  barsPerYear = null,
  tradingDaysPerYear = null,
  arbFriction = 0,
  rebalanceCost = 0,
  referenceValue = null,
} = {}) {
  const curvature = getDeltaBandCurvature({ price, cost, ratio })
  if (curvature === null) return null
  if (!Number.isFinite(arbFriction) || arbFriction < 0) return null
  if (!Number.isFinite(rebalanceCost) || rebalanceCost < 0) return null
  if (
    referenceValue !== null &&
    referenceValue !== undefined &&
    (!Number.isFinite(referenceValue) || referenceValue <= 0)
  ) {
    return null
  }

  let sigmaBar
  let barVolSource
  if (barVol !== undefined && barVol !== null) {
    if (!Number.isFinite(barVol) || barVol < 0) return null
    sigmaBar = barVol
    barVolSource = 'bar-vol'
  } else if (annualVol !== undefined && annualVol !== null) {
    const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
    if (!Number.isFinite(annualVol) || annualVol < 0 || annualBars === null) return null
    sigmaBar = annualVol / Math.sqrt(annualBars)
    barVolSource = 'annual-vol-scaled'
  } else {
    return null
  }

  const absCurvature = Math.abs(curvature)
  const dollarConvexity = curvature * price * price
  const bleedPerBar = 0.5 * absCurvature * price * price * sigmaBar * sigmaBar
  const bleedRatePerBar = bleedPerBar / price
  const friction = frictionAdjustedCurvatureBleed({
    curvatureBleed: bleedPerBar,
    sigmaBar,
    arbFriction,
  })
  const rawBandValue = (2 * Math.sqrt(price * cost * ratio) - price - cost) / (ratio - 1)
  const resolvedRef =
    referenceValue !== null && referenceValue !== undefined
      ? referenceValue
      : curvature < 0 && Number.isFinite(rawBandValue) && rawBandValue > 0
        ? rawBandValue
        : price
  const impulse = impulseRebalanceBuffer({
    price,
    curvature,
    referenceValue: resolvedRef,
    rebalanceCost,
  })
  const effectiveBleedPerBar = friction ? friction.effectiveBleed : bleedPerBar

  return {
    status: 'ok',
    inRange: curvature < 0,
    price,
    cost,
    ratio,
    curvature,
    absCurvature,
    dollarConvexity,
    barVol: sigmaBar,
    barVolSource,
    bleedPerBar,
    bleedRatePerBar,
    arbFriction,
    deadzoneRatio: friction?.deadzoneRatio ?? 0,
    bleedAttenuationFactor: friction?.attenuationFactor ?? 1,
    effectiveBleedPerBar,
    effectiveBleedRatePerBar: effectiveBleedPerBar / price,
    gammaNorm: impulse?.gammaNorm ?? 0,
    hysteresisBuffer: impulse?.hysteresisBuffer ?? 0,
    claimClass: 'exact-identity',
    executionAuthority: 'none',
  }
}

/**
 * Exact inverse bijection of getDeltaBands:
 * Given an observed or target concentrated range [lowerPrice, upperPrice],
 * entryPrice in [lowerPrice, upperPrice], and horizon horizonBars/formulaHorizonSessions > 0,
 * recovers the unique (impliedVol, impliedDeltaSlope, impliedAnchor) such that
 * getDeltaBands({ entryPrice, horizonBars, iv: impliedVol, deltaSlope: impliedDeltaSlope, z, barsPerYear }).long
 * reproduces [lowerPrice, impliedAnchor, upperPrice] to machine precision.
 */
export function invertDeltaBand({
  lowerPrice,
  upperPrice,
  entryPrice,
  formulaHorizonSessions,
  horizonBars,
  z = 1,
  barsPerYear,
  tradingDaysPerYear,
  realizedVol = null,
} = {}) {
  const resolvedHorizon = horizonBars !== undefined && horizonBars !== null ? horizonBars : formulaHorizonSessions
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
  if (annualBars === null || ![lowerPrice, upperPrice, entryPrice, resolvedHorizon, z].every(Number.isFinite)) {
    return null
  }
  if (lowerPrice <= 0 || upperPrice <= lowerPrice || resolvedHorizon <= 0 || z <= 0) {
    return null
  }
  const eps = Math.max(upperPrice, 1) * 1e-12
  if (entryPrice < lowerPrice - eps || entryPrice > upperPrice + eps) return null

  const observedRatio = Math.sqrt(upperPrice / lowerPrice)
  if (!(observedRatio > z)) return null

  const impliedAnchor = Math.sqrt(lowerPrice * upperPrice)
  const rho = Math.sqrt(observedRatio / z)
  const wave = (rho - 1) / (rho + 1)
  if (!(wave > 0 && wave < 1)) return null

  const tau = resolvedHorizon / (annualBars * 2 * Math.PI)
  const timeScale = Math.sqrt(tau)
  const impliedVol = wave / timeScale
  const rawSlope = (Math.sqrt(upperPrice / entryPrice) - 1) / (observedRatio - 1)
  const impliedDeltaSlope = clamp(rawSlope, 0, 1)
  const impliedShortDualSlope = 1 - impliedDeltaSlope
  const curvatureAtEntry = getDeltaBandCurvature({
    price: entryPrice,
    cost: impliedAnchor,
    ratio: observedRatio,
  })
  const dollarConvexityAtEntry = Number.isFinite(curvatureAtEntry) ? entryPrice * entryPrice * curvatureAtEntry : null
  const hasRealized = Number.isFinite(realizedVol) && realizedVol > 0
  const curvatureBleed = getDeltaBandCurvatureBleed({
    price: entryPrice,
    cost: impliedAnchor,
    ratio: observedRatio,
    annualVol: hasRealized ? realizedVol : impliedVol,
    barsPerYear: annualBars,
  })
  const resolvedTdpy = Number.isFinite(tradingDaysPerYear) && tradingDaysPerYear > 0 ? tradingDaysPerYear : annualBars

  return {
    status: 'ok',
    lowerPrice,
    upperPrice,
    entryPrice,
    impliedAnchor,
    observedRatio,
    tau,
    timeScale,
    wave,
    impliedVol,
    impliedDeltaSlope,
    impliedShortDualSlope,
    curvatureAtEntry,
    dollarConvexityAtEntry,
    curvatureBleed,
    realizedVol: hasRealized ? realizedVol : null,
    impliedMinusRealizedVol: hasRealized ? impliedVol - realizedVol : null,
    impliedToRealizedRatio: hasRealized ? impliedVol / realizedVol : null,
    horizonBars: resolvedHorizon,
    formulaHorizonSessions: resolvedHorizon,
    barsPerYear: annualBars,
    tradingDaysPerYear: resolvedTdpy,
    z,
    lawClaimClass: 'exact-identity',
    resultClaimClass: 'scenario-proxy',
    executionAuthority: 'none',
  }
}

/**
 * Spot-carry risk-neutral Bachelier option model:
 *   F = S * exp((r - q) * T),   sigma_T = normalVol * sqrt(T),   d = (F - K) / sigma_T
 *   C = exp(-r * T) * ((F - K) * N(d) + sigma_T * n(d))
 *   P = exp(-r * T) * ((K - F) * N(-d) + sigma_T * n(d))
 *
 * Unlike zero-drift martingale Bachelier, this model shares the exact risk-neutral
 * spot forward E^Q[S_T] = S * exp((r - q) * T) with Black-Scholes, yielding exact
 * closed-form analytical Delta, Gamma, Theta (annual & per-session), Rho, and Normal Vega
 * that satisfy Put-Call Parity identically.
 */
export function bachelierCarryOption({
  entryPrice,
  strikePrice,
  timeToExpirySessions,
  normalVol,
  riskFreeRate = 0,
  dividendYield = 0,
  type = 'put',
  barsPerYear,
  tradingDaysPerYear,
} = {}) {
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
  if (
    annualBars === null ||
    ![entryPrice, strikePrice, timeToExpirySessions, normalVol, riskFreeRate, dividendYield].every(Number.isFinite)
  ) {
    return null
  }
  const time = timeToExpirySessions / annualBars
  if (entryPrice <= 0 || strikePrice <= 0 || timeToExpirySessions <= 0 || normalVol <= 0 || time <= 0) {
    return null
  }
  const std = normalVol * Math.sqrt(time)
  if (!(std > 0)) return null

  const carryRate = riskFreeRate - dividendYield
  const forwardPrice = entryPrice * Math.exp(carryRate * time)
  const discount = Math.exp(-riskFreeRate * time)
  const d = (forwardPrice - strikePrice) / std
  const nd = normalCdf(d)
  const nNegD = normalCdf(-d)
  const pdf = normalPdf(d)
  const isPut = type === 'put'

  const rawCall = discount * ((forwardPrice - strikePrice) * nd + std * pdf)
  const rawPut = discount * ((strikePrice - forwardPrice) * nNegD + std * pdf)
  const rawPrice = isPut ? rawPut : rawCall
  const optionDelta = Math.exp(-dividendYield * time) * (isPut ? nd - 1 : nd)
  const optionGamma = (Math.exp((riskFreeRate - 2 * dividendYield) * time) * pdf) / std
  const optionThetaAnnual =
    riskFreeRate * rawPrice -
    carryRate * entryPrice * optionDelta -
    (discount * normalVol * pdf) / (2 * Math.sqrt(time))
  const optionThetaPerSession = optionThetaAnnual / annualBars
  const optionRhoPerPct = (time * (entryPrice * optionDelta - rawPrice)) / 100
  const optionNormalVegaPerUnit = discount * Math.sqrt(time) * pdf
  const spotScaledVegaPerPct = 0.01 * entryPrice * optionNormalVegaPerUnit

  return {
    d,
    forwardPrice,
    price: Math.max(0, rawPrice),
    optionDelta,
    optionGamma,
    optionThetaPerSession,
    optionThetaAnnual,
    // Keep optionVegaPerPct null because normalVol has quote/sqrt(year) units rather than lognormal %.
    optionVegaPerPct: null,
    optionNormalVegaPerUnit,
    spotScaledVegaPerPct,
    optionRhoPerPct,
    dividendYield,
    normalVol,
    barsPerYear: annualBars,
    driftConvention: 'risk-neutral-spot-carry',
    note: 'research-only: spot-carry risk-neutral Bachelier with analytical Theta and Rho',
  }
}
