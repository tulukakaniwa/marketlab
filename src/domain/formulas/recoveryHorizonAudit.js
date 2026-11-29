import { resolveAnnualBars } from './deltaBandOperators.js'

export function recoveryHorizonAudit(cycleStartPrice, anchorPrice, targetPrice, halfLifeSessions, side, availableAt) {
  const direction = side === 'short' ? -1 : 1
  const anchorGap = [anchorPrice, cycleStartPrice].every(Number.isFinite)
    ? (anchorPrice - cycleStartPrice) * direction
    : null
  const targetGap = [targetPrice, cycleStartPrice].every(Number.isFinite)
    ? (targetPrice - cycleStartPrice) * direction
    : null
  const rawRecoveryFraction =
    Number.isFinite(anchorGap) && anchorGap !== 0 && Number.isFinite(targetGap) ? targetGap / anchorGap : null
  return {
    side,
    cycleStartPrice,
    anchorPrice,
    targetPrice,
    halfLifeSessions,
    availableAt,
    anchorGap,
    targetGap,
    rawRecoveryFraction,
    recoveryFraction: rawRecoveryFraction,
  }
}

/**
 * Shared Theorem 1 finite-quantile horizon kernel:
 *   H_raw = HL * log2(1 / (1 - q)),   H_bars = ceil(H_raw),   0 < q < 1
 */
export function computeFiniteHorizonCore({ halfLifeBars, recoveryFraction } = {}) {
  const hl = positiveNumber(halfLifeBars)
  const q = Number(recoveryFraction)
  if (hl === null || !Number.isFinite(q)) {
    return { eligible: false, status: 'missing-input', reason: 'invalid-recovery-input' }
  }
  if (q >= 1) {
    return { eligible: false, status: 'model-gate-failed', reason: 'asymptotic-quantile-horizon-infinite' }
  }
  if (!(q > 0)) {
    return { eligible: false, status: 'model-gate-failed', reason: 'invalid-recovery-quantile' }
  }
  const horizonRaw = hl * (Math.log(1 / (1 - q)) / Math.log(2))
  if (!Number.isFinite(horizonRaw) || horizonRaw <= 0) {
    return { eligible: false, status: 'model-gate-failed', reason: 'non-finite-recovery-horizon' }
  }
  return {
    eligible: true,
    status: 'eligible',
    halfLifeBars: hl,
    recoveryFraction: q,
    horizonRaw,
    horizonBars: Math.ceil(horizonRaw),
  }
}

/**
 * Shared period-volatility standardized deviation kernel:
 *   sigma_period = sigma_annual * sqrt(H_bars / N_bars/year),   Z = x_t / sigma_period
 */
export function computePeriodVolatilityZ({
  costDistance,
  annualVol,
  horizonBars,
  barsPerYear = null,
  tradingDaysPerYear = null,
} = {}) {
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
  if (annualBars === null || ![costDistance, annualVol, horizonBars].every(Number.isFinite)) return null
  if (annualVol <= 0 || horizonBars <= 0) return null
  const periodVol = annualVol * Math.sqrt(horizonBars / annualBars)
  const zScore = periodVol > 0 ? costDistance / periodVol : 0
  return { annualBars, periodVol, zScore }
}

/**
 * Theorem 1 finite-quantile recovery horizon query:
 * Strictly enforces 0 < q < 1 (and optional [minQuantile, maxQuantile] band),
 * rejecting asymptotic q >= 1 (H -> +inf) and q <= 0 washouts.
 *   P_target = P_entry + q * (A - P_entry)
 *   H_bars = ceil(HL * log2(1 / (1 - q)))
 *   Z = x_t / (sigma_annual * sqrt(H_bars / barsPerYear))
 */
export function deriveFiniteQuantileHorizon({
  entryPrice,
  anchorPrice,
  recoveryFraction,
  halfLifeSessions = null,
  halfLifeBars = null,
  side = 'long',
  annualVol = null,
  barsPerYear = null,
  tradingDaysPerYear = null,
  minQuantile = 0,
  maxQuantile = 1,
} = {}) {
  const hl = positiveNumber(halfLifeBars) ?? positiveNumber(halfLifeSessions)
  const validBounds =
    Number.isFinite(minQuantile) &&
    Number.isFinite(maxQuantile) &&
    minQuantile >= 0 &&
    maxQuantile <= 1 &&
    minQuantile < maxQuantile
  if (![entryPrice, anchorPrice, recoveryFraction].every(Number.isFinite) || hl === null || !validBounds) {
    return quantileGate('missing-input', 'invalid-recovery-input', side, { resultClaimClass: 'missing-input' })
  }
  if (entryPrice <= 0 || anchorPrice <= 0) {
    return quantileGate('missing-input', 'invalid-recovery-input', side, { resultClaimClass: 'missing-input' })
  }

  const core = computeFiniteHorizonCore({ halfLifeBars: hl, recoveryFraction })
  if (!core.eligible) {
    return quantileGate(core.status, core.reason, side, { recoveryFraction })
  }
  if (recoveryFraction < minQuantile || recoveryFraction > maxQuantile) {
    return quantileGate('model-gate-failed', 'invalid-recovery-quantile', side, { recoveryFraction })
  }

  const direction = side === 'short' ? -1 : 1
  const anchorGap = (anchorPrice - entryPrice) * direction
  if (!(anchorGap > 0)) {
    return quantileGate('not-applicable', 'entry-at-or-beyond-anchor', side, {
      entryPrice,
      anchorPrice,
      recoveryFraction,
    })
  }

  const targetPrice = entryPrice + recoveryFraction * (anchorPrice - entryPrice)
  const costDistance = (entryPrice - anchorPrice) / anchorPrice
  const volZ = computePeriodVolatilityZ({
    costDistance,
    annualVol,
    horizonBars: core.horizonBars,
    barsPerYear,
    tradingDaysPerYear,
  })
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })

  return {
    status: 'eligible',
    eligible: true,
    side,
    entryPrice,
    anchorPrice,
    targetPrice,
    recoveryFraction,
    halfLifeBars: hl,
    halfLifeSessions: hl,
    horizonRaw: core.horizonRaw,
    horizonBars: core.horizonBars,
    modelHorizonSessions: core.horizonBars,
    costDistance,
    periodVol: volZ?.periodVol ?? null,
    zScore: volZ?.zScore ?? null,
    barsPerYear: volZ?.annualBars ?? annualBars,
    formula: 'H=ceil(HL*log2(1/(1-q)))',
    identityClaimClass: 'exact-identity',
    resultClaimClass: 'scenario-proxy',
    executionAuthority: 'none',
  }
}

function quantileGate(status, reason, side, extra = {}) {
  return {
    status,
    eligible: false,
    reason,
    side,
    identityClaimClass: 'exact-identity',
    resultClaimClass: null,
    executionAuthority: 'none',
    ...extra,
  }
}

function positiveNumber(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}
