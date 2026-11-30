import { resolveAnnualBarsBasis } from '../market-data/tdpy.js'
import {
  computeExactConvexityBleed,
  concentratedLpCurvature,
  concentratedLpDerivative,
  concentratedLpValue,
} from './exactConvexityBleed.js'
import { clamp } from './probability.js'

export const EXPONENTIAL_GET_DELTA_SOURCE = {
  id: '943334771f',
  title: '永久uni期权计算',
  status: 'implemented',
}

/**
 * Exact Möbius involution on [0, 1] induced by numéraire / price-reciprocal inversion J(P) = P0^2 / P:
 *   I_r(d) = (1 - d) / (d * (r - 1) + 1),   satisfying I_r(I_r(d)) === d,  I_r(0) = 1,  I_r(1) = 0,
 * with unique self-dual fixed point d*(r) = 1 / (sqrt(r) + 1) where C_long(P0, d*, r) === P0.
 */
export function mobiusReciprocalDelta(d, r) {
  if (!Number.isFinite(d) || !Number.isFinite(r) || r <= 1) return null
  const clamped = clamp(d, 0, 1)
  return (1 - clamped) / (clamped * (r - 1) + 1)
}

export function neutralSelfDualDelta(r) {
  if (!Number.isFinite(r) || r <= 1) return null
  return 1 / (Math.sqrt(r) + 1)
}

/**
 * Global singularity-free exponential GetDelta forward operator:
 *   tau = horizonBars / (barsPerYear * 2 * pi),  omega = iv * sqrt(tau) > 0
 *   r_T = exp(4 * omega) * z > z >= 1
 * Domain contract: price > 0, horizonBars > 0, iv > 0, z >= 1 (required for r_T > 1
 * across all omega > 0 so [C / r_T, C * r_T] is strictly ordered and non-inverted).
 */
export function getExponentialDeltaBands({
  entryPrice,
  price,
  formulaHorizonSessions,
  horizonBars,
  iv,
  deltaSlope,
  delta,
  z = 1,
  barsPerYear,
  tradingDaysPerYear,
  feeRate = 0,
  sigmaJumpBar = 0,
} = {}) {
  const P = price !== undefined && price !== null ? price : entryPrice
  const resolvedHorizon = horizonBars !== undefined && horizonBars !== null ? horizonBars : formulaHorizonSessions
  const d = deltaSlope !== undefined && deltaSlope !== null ? deltaSlope : delta
  const annualBars = resolveAnnualBarsBasis({ barsPerYear, tradingDaysPerYear }).barsPerYear

  if (annualBars === null || ![P, resolvedHorizon, iv, d, z, feeRate, sigmaJumpBar].every(Number.isFinite)) {
    return null
  }
  if (P <= 0 || resolvedHorizon <= 0 || iv <= 0 || z < 1 || feeRate < 0 || sigmaJumpBar < 0) return null

  const tau = resolvedHorizon / (annualBars * 2 * Math.PI)
  const timeScale = Math.sqrt(tau)
  const omega = iv * timeScale
  const rawRatio = Math.exp(4 * omega)
  const longRatio = rawRatio * z
  if (!Number.isFinite(rawRatio) || !Number.isFinite(longRatio) || longRatio <= 1) return null

  const shortRatio = 1 / longRatio
  const longCost = (P * Math.pow(d * longRatio - d + 1, 2)) / longRatio
  const shortCost = (P * Math.pow(d * shortRatio - d + 1, 2)) / shortRatio

  const long = {
    high: longCost * longRatio,
    cost: longCost,
    low: longCost / longRatio,
    ratio: longRatio,
  }
  const short = {
    high: shortCost / shortRatio,
    cost: shortCost,
    low: shortCost * shortRatio,
    ratio: shortRatio,
  }

  const barVol = iv / Math.sqrt(annualBars)
  const longCurvature = concentratedLpCurvature(P, long.cost, longRatio)
  const shortCurvature = concentratedLpCurvature(P, short.cost, longRatio)
  const longExactBleed = computeExactConvexityBleed({
    price: P,
    sigmaDiffBar: barVol,
    sigmaJumpBar,
    feeRate,
    C: long.cost,
    r: longRatio,
  })
  const shortExactBleed = computeExactConvexityBleed({
    price: P,
    sigmaDiffBar: barVol,
    sigmaJumpBar,
    feeRate,
    C: short.cost,
    r: longRatio,
  })
  const longBleedPerBar = longCurvature !== null ? 0.5 * Math.abs(longCurvature) * P * P * barVol * barVol : null
  const shortBleedPerBar = shortCurvature !== null ? 0.5 * Math.abs(shortCurvature) * P * P * barVol * barVol : null
  const shortRemainingLongSlope = concentratedLpDerivative(P, short.cost, longRatio)
  const shortMirrorPayoff = concentratedLpValue(P, short.cost, longRatio)
  const resolvedTdpy = Number.isFinite(tradingDaysPerYear) && tradingDaysPerYear > 0 ? tradingDaysPerYear : annualBars

  return {
    mode: 'exponential',
    sourceId: EXPONENTIAL_GET_DELTA_SOURCE.id,
    sourceTitle: EXPONENTIAL_GET_DELTA_SOURCE.title,
    status: EXPONENTIAL_GET_DELTA_SOURCE.status,
    variables: {
      P,
      T: resolvedHorizon,
      horizonBars: resolvedHorizon,
      s: iv,
      d,
      barsPerYear: annualBars,
      tradingDaysPerYear: resolvedTdpy,
    },
    tau,
    barsPerYear: annualBars,
    barVol,
    timeScale,
    omega,
    wave: omega,
    rT: rawRatio,
    longRatio,
    shortRatio,
    long: {
      ...long,
      localSlopeAtEntry: concentratedLpDerivative(P, long.cost, longRatio),
      payoffAtEntry: concentratedLpValue(P, long.cost, longRatio),
      curvatureAtEntry: longCurvature,
      dollarConvexityAtEntry: Number.isFinite(longCurvature) ? P * P * longCurvature : null,
      curvatureBleedPerBar: longBleedPerBar,
      curvatureBleedRatePerBar: Number.isFinite(longBleedPerBar) ? longBleedPerBar / P : null,
      exactBleed: longExactBleed,
    },
    short: {
      ...short,
      remainingLongSlopeAtEntry: shortRemainingLongSlope,
      localSlopeAtEntry: Number.isFinite(shortRemainingLongSlope) ? shortRemainingLongSlope - 1 : null,
      payoffAtEntry: Number.isFinite(shortMirrorPayoff) ? short.cost + P - shortMirrorPayoff : null,
      unhedgedMirrorValueAtEntry: shortMirrorPayoff,
      curvatureAtEntry: shortCurvature,
      dollarConvexityAtEntry: Number.isFinite(shortCurvature) ? P * P * shortCurvature : null,
      curvatureBleedPerBar: shortBleedPerBar,
      curvatureBleedRatePerBar: Number.isFinite(shortBleedPerBar) ? shortBleedPerBar / P : null,
      exactBleed: shortExactBleed,
    },
  }
}

/**
 * Exact closed-form logarithmic inverse of getExponentialDeltaBands:
 *   r = sqrt(U / L),  omega_implied = 0.25 * ln(r / z),  sigma_implied = omega_implied / sqrt(tau)
 * Domain contract: 0 < L < U, horizonBars > 0, z >= 1 (so r_T = e^{4*omega} * z > z >= 1).
 */
export function invertExponentialDeltaBand({
  lower,
  lowerPrice,
  upper,
  upperPrice,
  markPrice,
  entryPrice,
  formulaHorizonSessions,
  horizonBars,
  z = 1,
  barsPerYear,
  tradingDaysPerYear,
  realizedVol = null,
  feeRate = 0,
} = {}) {
  const L = lowerPrice !== undefined && lowerPrice !== null ? lowerPrice : lower
  const U = upperPrice !== undefined && upperPrice !== null ? upperPrice : upper
  const resolvedHorizon = horizonBars !== undefined && horizonBars !== null ? horizonBars : formulaHorizonSessions
  const annualBars = resolveAnnualBarsBasis({ barsPerYear, tradingDaysPerYear }).barsPerYear

  if (annualBars === null || ![L, U, resolvedHorizon, z, feeRate].every(Number.isFinite)) return null
  if (L <= 0 || U <= L || resolvedHorizon <= 0 || z < 1 || feeRate < 0) return null

  const ratio = Math.sqrt(U / L)
  if (!(ratio > z) || ratio <= 1) return null

  const impliedAnchor = Math.sqrt(L * U)
  const rawPrice = entryPrice !== undefined && entryPrice !== null ? entryPrice : markPrice
  const P = rawPrice !== undefined && rawPrice !== null ? rawPrice : impliedAnchor
  if (!Number.isFinite(P) || P <= 0) return null

  const tau = resolvedHorizon / (annualBars * 2 * Math.PI)
  const timeScale = Math.sqrt(tau)
  const omegaImplied = 0.25 * Math.log(ratio / z)
  if (!Number.isFinite(omegaImplied) || omegaImplied <= 0) return null

  const ivImplied = omegaImplied / timeScale
  const rawSlope = (Math.sqrt(U / P) - 1) / (ratio - 1)
  const impliedDeltaLong = clamp(rawSlope, 0, 1)
  const impliedDeltaShort = 1 - impliedDeltaLong

  const curvatureAtEntry = concentratedLpCurvature(P, impliedAnchor, ratio)
  const dollarConvexityAtEntry = Number.isFinite(curvatureAtEntry) ? P * P * curvatureAtEntry : null
  const hasRealized = Number.isFinite(realizedVol) && realizedVol > 0
  const effectiveAnnualVol = hasRealized ? realizedVol : ivImplied
  const barVol = effectiveAnnualVol / Math.sqrt(annualBars)
  const bleedPerBar = Number.isFinite(curvatureAtEntry)
    ? 0.5 * Math.abs(curvatureAtEntry) * P * P * barVol * barVol
    : null
  const exactBleed = computeExactConvexityBleed({
    price: P,
    sigmaDiffBar: barVol,
    feeRate,
    C: impliedAnchor,
    r: ratio,
  })
  const resolvedTdpy = Number.isFinite(tradingDaysPerYear) && tradingDaysPerYear > 0 ? tradingDaysPerYear : annualBars

  return {
    mode: 'exponential',
    status: 'ok',
    lowerPrice: L,
    upperPrice: U,
    entryPrice: P,
    impliedAnchor,
    ratio,
    observedRatio: ratio,
    tau,
    timeScale,
    omegaImplied,
    wave: omegaImplied,
    ivImplied,
    impliedVol: ivImplied,
    impliedDeltaLong,
    impliedDeltaShort,
    impliedDeltaSlope: impliedDeltaLong,
    impliedShortDualSlope: impliedDeltaShort,
    curvatureAtEntry,
    dollarConvexityAtEntry,
    curvatureBleed: exactBleed
      ? {
          status: 'ok',
          inRange: curvatureAtEntry < 0,
          price: P,
          cost: impliedAnchor,
          ratio,
          curvature: curvatureAtEntry,
          bleedPerBar,
          bleedRatePerBar: Number.isFinite(bleedPerBar) ? bleedPerBar / P : null,
          effectiveBleedPerBar: exactBleed.totalBleed,
          effectiveBleedRatePerBar: exactBleed.totalBleed / P,
          ...exactBleed,
        }
      : null,
    realizedVol: hasRealized ? realizedVol : null,
    impliedMinusRealizedVol: hasRealized ? ivImplied - realizedVol : null,
    impliedToRealizedRatio: hasRealized ? ivImplied / realizedVol : null,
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
