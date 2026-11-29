import { estimateCumulativeFundingProxy, netCarry } from '../../formulas/core.js'
import { fieldState } from './formulaPathState.js'

export function resolveFormulaPathCarry({
  input = {},
  horizon = null,
  formulaHorizonSessions = null,
  intervalMinutes = null,
} = {}) {
  const hasPerpTwap = positive(input.perpTwap) !== null
  const hasSpotTwap = positive(input.spotTwap) !== null
  const hasFundingInputs = hasPerpTwap && hasSpotTwap
  const derivedDurationHours = positive(intervalMinutes) ? intervalMinutes / 60 : null
  const fundingSessionDurationHours = positive(input.fundingSessionDurationHours) ?? derivedDurationHours
  const fundingSessionCalendarId =
    nonEmptyString(input.fundingSessionCalendarId) ?? (derivedDurationHours !== null ? 'CRYPTO-UTC-8H' : null)
  const fundingPositionSide = ['long', 'short'].includes(input.fundingPositionSide) ? input.fundingPositionSide : null
  const recoveryNotionalBasis = nonEmptyString(input.recoveryNotionalBasis)
  const fundingNotionalBasis = nonEmptyString(input.fundingNotionalBasis)
  const fundingState = fieldState({
    source: 'funding',
    status: 'proxy-only',
    inputMode: hasFundingInputs ? 'real' : 'fallback',
    missingInputs: [
      'exchange-schedule',
      'settlement-history',
      hasPerpTwap ? null : 'perpTwap',
      hasSpotTwap ? null : 'spotTwap',
      formulaHorizonSessions ? null : 'formula-derived-horizon',
      fundingSessionDurationHours ? null : 'funding-session-duration-hours',
    ].filter(Boolean),
  })
  const funding =
    hasFundingInputs && formulaHorizonSessions && fundingSessionDurationHours
      ? estimateCumulativeFundingProxy({
          perpTwap: positive(input.perpTwap),
          spotTwap: positive(input.spotTwap),
          horizonHours: formulaHorizonSessions * fundingSessionDurationHours,
        })
      : null
  const carry = funding
    ? netCarry({
        cycleStartPrice: horizon?.cycleStartPrice,
        targetPrice: horizon?.targetPrice,
        side: horizon?.side,
        cumulativeFundingProxy: funding.cumulativeFundingProxy,
        fundingPositionSide,
        recoveryNotionalBasis,
        fundingNotionalBasis,
        fundingHorizonHours: funding.horizonHours,
        comparisonHorizon: {
          sessions: formulaHorizonSessions,
          sessionDurationHours: fundingSessionDurationHours,
          sessionCalendarId: fundingSessionCalendarId,
          source: horizon?.targetSource ?? horizon?.mode,
          availableAt: horizon?.availableAt,
        },
      })
    : null
  const carryState = fieldState({
    source: 'net-carry',
    status: carry ? 'proxy-only' : 'missing-input',
    inputMode: carry ? 'explicit-scenario' : 'missing-input',
    missingInputs: [
      funding ? null : 'cumulative-funding-proxy',
      horizon?.targetPrice ? null : 'target-price',
      horizon?.side ? null : 'recovery-side',
      fundingPositionSide ? null : 'funding-position-side',
      fundingSessionCalendarId ? null : 'funding-session-calendar-id',
      recoveryNotionalBasis ? null : 'recovery-notional-basis',
      recoveryNotionalBasis && recoveryNotionalBasis === fundingNotionalBasis ? null : 'common-notional-basis',
    ].filter(Boolean),
    context: carry?.comparisonHorizon ?? null,
  })
  return { funding, carry, fundingState, carryState }
}

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}
