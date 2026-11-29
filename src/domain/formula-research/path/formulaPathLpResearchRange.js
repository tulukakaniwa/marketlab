import { resolveAnnualBars } from '../../formulas/core.js'

/**
 * Build a display-only LP research interval from the same dynamic horizon and
 * volatility wave already used by GetDelta.
 *
 * Exponential GetDelta defines r_T = e^{4*omega}. A Uniswap-style price interval is
 * naturally expressed in sqrt-price space, so the range factor is sqrt(r_T).
 * This is a research scenario only: it does not declare liquidity, inventory,
 * fees, IL or PnL and must never be consumed as an executable LP position.
 */
export function deriveFormulaPathLpResearchRange({
  bandAnchor,
  deltaBands,
  horizon,
  iv,
  barsPerYear,
  tradingDaysPerYear,
  deltaAvailability,
  deltaMode = 'exponential',
} = {}) {
  const anchor = positive(bandAnchor)
  const isLegacyPade = deltaMode === 'pade-legacy'
  const wave = resolveWave({ deltaBands, horizon, iv, barsPerYear, tradingDaysPerYear, isLegacyPade })
  const ratio =
    positive(deltaBands?.longRatio) ??
    positive(deltaBands?.rT) ??
    (wave ? (isLegacyPade ? Math.pow((1 + wave) / (1 - wave), 2) : Math.exp(4 * wave)) : null)
  const factor = ratio ? Math.sqrt(ratio) : null
  if (!anchor || !Number.isFinite(factor) || factor <= 1) {
    const status = unavailableStatus(deltaAvailability)
    return {
      status,
      available: false,
      source: 'formula-derived-lp-research-range',
      inputMode: 'formula-derived-research-scenario',
      isSynthetic: true,
      missingInputs:
        deltaAvailability?.missingInputs?.length || status !== 'missing-input'
          ? [...(deltaAvailability?.missingInputs ?? [])]
          : ['formula-derived-getdelta-wave'],
      blockedReasons: [...(deltaAvailability?.blockedReasons ?? [])],
      executionAuthority: 'none',
      lowerPrice: null,
      upperPrice: null,
    }
  }

  return {
    status: 'research-only',
    available: true,
    source: 'formula-derived-lp-research-range',
    inputMode: 'formula-derived-research-scenario',
    isSynthetic: true,
    missingInputs: [],
    blockedReasons: [],
    executionAuthority: 'none',
    claimClass: 'scenario-proxy',
    lowerPrice: anchor / factor,
    upperPrice: anchor * factor,
    rangeFactor: factor,
    formula: isLegacyPade ? 'LP=[P/sqrt(r(T)),P*sqrt(r(T))]' : 'LP=[P/sqrt(r_T),P*sqrt(r_T)], r_T=e^{4ω}',
    availableAt: horizon?.availableAt ?? null,
    horizonSessions: horizon?.modelHorizonSessions ?? null,
    recoveryFraction: horizon?.recoveryFraction ?? null,
    wave,
    rT: ratio,
  }
}

function unavailableStatus(deltaAvailability) {
  return ['missing-input', 'not-applicable', 'model-gate-failed'].includes(deltaAvailability?.status)
    ? deltaAvailability.status
    : 'missing-input'
}

function resolveWave({ deltaBands, horizon, iv, barsPerYear, tradingDaysPerYear, isLegacyPade }) {
  const direct = positive(deltaBands?.omega ?? deltaBands?.wave)
  if (direct && (!isLegacyPade || direct < 1)) return direct
  const sessions = positive(horizon?.modelHorizonSessions)
  const sigma = positive(iv)
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
  if (!sessions || !sigma || !annualBars) return null
  const wave = sigma * Math.sqrt(sessions / (annualBars * 2 * Math.PI))
  if (!Number.isFinite(wave) || wave <= 0) return null
  return isLegacyPade && wave >= 1 ? null : wave
}

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}
