const TDPY = {
  crypto: { value: 365, basis: 'crypto', label: '加密 365' },
  us: { value: 252, basis: 'us', label: '美股 252' },
  hk: { value: 242, basis: 'hk', label: '港股 242' },
  cn: { value: 242, basis: 'cn', label: 'A 股 242' },
  missing: { value: null, basis: 'missing-input', label: '待识别' },
}

const CRYPTO_TOKENS = ['BTC', 'ETH', 'USDT', 'USDC', 'BNB', 'SOL']

export const MARKET_SESSION_MINUTES = Object.freeze({
  crypto: 1440,
  us: 390,
  hk: 330,
  cn: 240,
})

export const INTRADAY_INTERVALS = Object.freeze([
  Object.freeze({ id: '1m', label: '1m', minutes: 1, isIntraday: true }),
  Object.freeze({ id: '5m', label: '5m', minutes: 5, isIntraday: true }),
  Object.freeze({ id: '15m', label: '15m', minutes: 15, isIntraday: true }),
  Object.freeze({ id: '1h', label: '1h', minutes: 60, isIntraday: true }),
  Object.freeze({ id: '4h', label: '4h', minutes: 240, isIntraday: true }),
  Object.freeze({ id: '1d', label: '1d', minutes: 1440, isIntraday: false }),
])

const DAILY_ALIASES = new Set(['1d', '1D', 'D', 'day', 'daily', '1日'])
const MINUTE_ALIASES = new Map([
  ['1', '1m'],
  ['5', '5m'],
  ['15', '15m'],
  ['60', '1h'],
  ['240', '4h'],
])
const MARKET_LABELS = {
  crypto: '加密',
  us: '美股',
  hk: '港股',
  cn: 'A 股',
}

export function inferTdpy(sample) {
  if (!sample || typeof sample !== 'object') return { ...TDPY.missing }

  const market = sample.market
  const symbol = String(sample.symbol || '').toUpperCase()

  if (market === '加密') return { ...TDPY.crypto }
  if (CRYPTO_TOKENS.some((token) => symbol.includes(token))) return { ...TDPY.crypto }

  if (market === '港股') return { ...TDPY.hk }
  if (/\.HK$/.test(symbol)) return { ...TDPY.hk }

  if (market === 'A股') return { ...TDPY.cn }
  if (/^\d{6}$/.test(symbol)) return { ...TDPY.cn }

  if (market === '美股') return { ...TDPY.us }
  if (/^[A-Z]{1,5}$/.test(symbol)) return { ...TDPY.us }

  return { ...TDPY.missing }
}

export function normalizeInterval(interval) {
  if (interval === undefined || interval === null) return '1d'
  const raw = String(interval).trim()
  if (!raw) return '1d'
  if (DAILY_ALIASES.has(raw)) return '1d'
  if (MINUTE_ALIASES.has(raw)) return MINUTE_ALIASES.get(raw)
  const match = /^([1-9]\d*)(m|h)$/i.exec(raw)
  if (!match) return null
  const amount = Number(match[1])
  const unit = match[2].toLowerCase()
  const minutes = unit === 'h' ? amount * 60 : amount
  if (!Number.isFinite(minutes) || minutes <= 0) return null
  const preset = INTRADAY_INTERVALS.find((entry) => entry.minutes === minutes)
  if (preset) return preset.id
  return `${amount}${unit}`
}

function parseIntervalMinutes(normalizedInterval) {
  if (!normalizedInterval || normalizedInterval === '1d') return null
  const match = /^([1-9]\d*)(m|h)$/.exec(normalizedInterval)
  if (!match) return null
  const amount = Number(match[1])
  return match[2] === 'h' ? amount * 60 : amount
}

export function resolveIntervalMinutes(interval) {
  const normalized = normalizeInterval(interval)
  if (!normalized || normalized === '1d') return null
  return parseIntervalMinutes(normalized)
}

export function resolveAnnualBarsBasis(arg) {
  if (typeof arg === 'number') {
    const value = Number.isFinite(arg) && arg > 0 ? arg : null
    return { barsPerYear: value, tradingDaysPerYear: value }
  }
  if (arg && typeof arg === 'object') {
    const explicitBars =
      arg.barsPerYear !== undefined && arg.barsPerYear !== null
        ? Number.isFinite(arg.barsPerYear) && arg.barsPerYear > 0
          ? arg.barsPerYear
          : null
        : undefined
    const explicitTdpy =
      Number.isFinite(arg.tradingDaysPerYear) && arg.tradingDaysPerYear > 0 ? arg.tradingDaysPerYear : null
    const barsPerYear = explicitBars !== undefined ? explicitBars : explicitTdpy
    return {
      barsPerYear,
      tradingDaysPerYear: explicitTdpy ?? barsPerYear,
    }
  }
  return { barsPerYear: null, tradingDaysPerYear: null }
}

export function resolveBarsPerDay({ sample, market, symbol, basis, interval } = {}) {
  const normalizedInterval = normalizeInterval(interval ?? sample?.interval ?? sample?.timeframe)
  const hasExplicitBasis = typeof basis === 'string' && Object.hasOwn(MARKET_SESSION_MINUTES, basis)
  const inferred = hasExplicitBasis
    ? { basis, value: TDPY[basis]?.value ?? null, label: TDPY[basis]?.label ?? TDPY.missing.label }
    : inferTdpy({
        ...(sample && typeof sample === 'object' ? sample : {}),
        ...(market !== undefined ? { market } : {}),
        ...(symbol !== undefined ? { symbol } : {}),
      })
  const resolvedBasis = inferred.basis
  const sessionMinutesPerDay = MARKET_SESSION_MINUTES[resolvedBasis] ?? null

  if (normalizedInterval === null) {
    return {
      barsPerDay: null,
      sessionCandlesPerDay: null,
      basis: 'invalid-interval',
      interval: null,
      intervalMinutes: null,
      sessionMinutesPerDay,
    }
  }

  if (normalizedInterval === '1d') {
    return {
      barsPerDay: 1,
      sessionCandlesPerDay: 1,
      basis: resolvedBasis,
      interval: '1d',
      intervalMinutes: null,
      sessionMinutesPerDay,
    }
  }

  const intervalMinutes = parseIntervalMinutes(normalizedInterval)
  if (resolvedBasis === 'missing-input' || sessionMinutesPerDay === null || !intervalMinutes) {
    return {
      barsPerDay: null,
      sessionCandlesPerDay: null,
      basis: 'missing-input',
      interval: normalizedInterval,
      intervalMinutes,
      sessionMinutesPerDay: null,
    }
  }

  const barsPerDay = sessionMinutesPerDay / intervalMinutes
  return {
    barsPerDay,
    sessionCandlesPerDay: Math.ceil(barsPerDay),
    basis: resolvedBasis,
    interval: normalizedInterval,
    intervalMinutes,
    sessionMinutesPerDay,
  }
}

export function resolveBarsPerYear({ sample, interval, tradingDaysPerYear } = {}) {
  const resolvedSample = sample && typeof sample === 'object' ? sample : null
  const inferred = inferTdpy(resolvedSample)
  const hasExplicitTdpy = Number.isFinite(Number(tradingDaysPerYear)) && Number(tradingDaysPerYear) > 0
  const resolvedTdpy = hasExplicitTdpy ? Number(tradingDaysPerYear) : inferred.value
  const effectiveInterval = interval ?? resolvedSample?.interval ?? resolvedSample?.timeframe
  const dayMeta = resolveBarsPerDay({
    sample: resolvedSample,
    basis: inferred.basis,
    interval: effectiveInterval,
  })

  if (dayMeta.basis === 'invalid-interval') {
    return {
      barsPerYear: null,
      tradingDaysPerYear: resolvedTdpy ?? null,
      barsPerDay: null,
      sessionCandlesPerDay: null,
      interval: null,
      intervalMinutes: null,
      sessionMinutesPerDay: dayMeta.sessionMinutesPerDay,
      basis: 'invalid-interval',
      label: '无效周期',
    }
  }

  const isOverride = hasExplicitTdpy && resolvedTdpy !== inferred.value
  const resolvedBasis = isOverride ? 'explicit-override' : inferred.basis

  if (dayMeta.interval === '1d') {
    if (!Number.isFinite(resolvedTdpy) || resolvedTdpy <= 0) {
      return {
        barsPerYear: null,
        tradingDaysPerYear: null,
        barsPerDay: 1,
        sessionCandlesPerDay: 1,
        interval: '1d',
        intervalMinutes: null,
        sessionMinutesPerDay: dayMeta.sessionMinutesPerDay,
        basis: inferred.basis,
        label: inferred.label,
      }
    }
    return {
      barsPerYear: resolvedTdpy,
      tradingDaysPerYear: resolvedTdpy,
      barsPerDay: 1,
      sessionCandlesPerDay: 1,
      interval: '1d',
      intervalMinutes: null,
      sessionMinutesPerDay: dayMeta.sessionMinutesPerDay,
      basis: resolvedBasis,
      label: isOverride ? `手动覆盖 ${resolvedTdpy}` : inferred.label,
    }
  }

  if (!Number.isFinite(resolvedTdpy) || resolvedTdpy <= 0 || !Number.isFinite(dayMeta.barsPerDay)) {
    return {
      barsPerYear: null,
      tradingDaysPerYear: resolvedTdpy ?? null,
      barsPerDay: dayMeta.barsPerDay,
      sessionCandlesPerDay: dayMeta.sessionCandlesPerDay,
      interval: dayMeta.interval,
      intervalMinutes: dayMeta.intervalMinutes,
      sessionMinutesPerDay: dayMeta.sessionMinutesPerDay,
      basis: dayMeta.basis,
      label: inferred.label,
    }
  }

  const barsPerYear = resolvedTdpy * dayMeta.barsPerDay
  const prefix = MARKET_LABELS[inferred.basis] ?? '手动'
  return {
    barsPerYear,
    tradingDaysPerYear: resolvedTdpy,
    barsPerDay: dayMeta.barsPerDay,
    sessionCandlesPerDay: dayMeta.sessionCandlesPerDay,
    interval: dayMeta.interval,
    intervalMinutes: dayMeta.intervalMinutes,
    sessionMinutesPerDay: dayMeta.sessionMinutesPerDay,
    basis: resolvedBasis,
    label: `${prefix} ${dayMeta.interval} · ${barsPerYear}`,
  }
}
