import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { uniswapV3Inventory } from '../../../../src/domain/formulas/core.js'

export const SUPPORTED_MARKETS = new Set(['A股', '港股'])
export const SUPPORTED_FORMATS = new Set(['markdown', 'json'])
export const DEFAULT_NAME_MAP_RELATIVE_PATH = '.agents/skills/china-stock-selection/references/stock-names.json'

export const ALCOHOL_SYMBOLS = new Set([
  '600519', '000858', '000568', '002304', '603369',
  '000799', '600809', '000596', '600779',
])
export const REALESTATE_SYMBOLS = new Set(['000002', '600048', '001979'])
export const NORTHEAST_SYMBOLS = new Set(['000661', '600346', '600760'])
export const BANK_SYMBOLS = new Set([
  '000001', '002142', '600000', '600015', '600016', '600036',
  '600919', '600926', '601009', '601166', '601169', '601229',
  '601288', '601328', '601398', '601658', '601818', '601838',
  '601916', '601939', '601988', '601998',
])
export const EXCLUDED_SYMBOLS = new Set([
  ...ALCOHOL_SYMBOLS,
  ...REALESTATE_SYMBOLS,
  ...NORTHEAST_SYMBOLS,
  ...BANK_SYMBOLS,
])

// 社保基金 Q1 2026 持仓白名单 (akshare stock_gdfx_free_top_10_em)
export const SHEBAO_WHITELIST = new Set([
  '000408', '000708', '000776', '000786', '000807', '000876', '000963',
  '000975', '000983', '001391', '001979', '002001', '002027', '002028',
  '002179', '002236', '002311', '002459', '002463', '002594', '002648',
  '002916', '002938', '300122', '300124', '300347', '300413', '300433',
  '300628', '300760', '300832', '300866', '300979', '600019', '600031',
  '600048', '600066', '600085', '600089', '600176', '600183', '600188',
  '600196', '600219', '600233', '600309', '600362', '600415', '600426',
  '600489', '600547', '600690', '600741', '600803', '600930', '600958',
  '600989', '601012', '601058', '601100', '601111', '601117', '601319',
  '601336', '601377', '601628', '601633', '601872', '601877', '601888',
  '601898', '601901', '603195', '605117', '688036', '688187', '000799',
  '000988', '002281', '002837',
])

export function defaultNameMapPath() {
  return DEFAULT_NAME_MAP_RELATIVE_PATH
}

export function loadNameMap(path) {
  if (!existsSync(path)) return {}
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    console.warn(`cannot read stock name map ${path}: ${error.message}`)
    return {}
  }
}

export function resolveInstrumentName(entry, nameMap) {
  const symbol = String(entry.symbol ?? '')
  const mapped = nameMap[symbol] ?? nameMap[symbol.replace('.HK', '_HK')]
  if (mapped?.name) return { name: mapped.name, source: mapped.source ?? 'local-name-map' }
  const label = String(entry.label ?? '')
  const unresolved = !label || label === symbol || label === symbol.replace('.HK', '_HK')
  return { name: unresolved ? symbol : label, source: unresolved ? 'unresolved-local-index' : 'stock-index' }
}

export const SYNTHETIC_CK_GEOMETRY_DISCLOSURE = Object.freeze({
  model: 'synthetic-ck-uniswap-v3-geometry',
  inputMode: 'synthetic',
  liquidity: 1,
  rangeRule: 'ATR-derived symmetric range around the rolling cost anchor',
  normalizationRule: 'unit-liquidity value divided by the same synthetic range valued at its rolling cost anchor',
  interpretation: 'dimensionless geometry diagnostic relative to the rolling-anchor reference',
  limitation: 'not a real LP position, token holding, fee income, or investment return',
})

export function buildSyntheticCkGeometryState(market, row) {
  if (!market || !row || !Number.isFinite(market.costAnchor) || market.costAnchor <= 0) return null
  if (!Number.isFinite(row.close) || row.close <= 0) return null

  const rangeWidth = Math.min(Math.max(market.atrPercent ?? 0.05, 0.03), 0.5)
  const lowerPrice = market.costAnchor * Math.max(1 - rangeWidth, 0.001)
  const upperPrice = market.costAnchor * (1 + rangeWidth)
  const geometry = uniswapV3Inventory({
    markPrice: row.close,
    lowerPrice,
    upperPrice,
    liquidity: SYNTHETIC_CK_GEOMETRY_DISCLOSURE.liquidity,
  })
  const anchorReference = uniswapV3Inventory({
    markPrice: market.costAnchor,
    lowerPrice,
    upperPrice,
    liquidity: SYNTHETIC_CK_GEOMETRY_DISCLOSURE.liquidity,
  })
  if (!Number.isFinite(geometry?.value) || !Number.isFinite(anchorReference?.value) || anchorReference.value <= 0) return null

  return {
    model: SYNTHETIC_CK_GEOMETRY_DISCLOSURE.model,
    inputMode: SYNTHETIC_CK_GEOMETRY_DISCLOSURE.inputMode,
    normalizedValue: geometry.value / anchorReference.value,
    unitLiquidityValue: geometry.value,
    anchorReferenceValue: anchorReference.value,
    region: geometry.zone,
    lowerPrice,
    upperPrice,
    rangeWidth,
    rangeWidthPct: rangeWidth * 100,
  }
}

export function passesAshareShebaoFilter(entry, whitelist, required = true) {
  if (!required || entry?.market !== 'A股') return true
  return whitelist instanceof Set && whitelist.has(String(entry?.symbol ?? ''))
}

export function isPositiveMonotonicMeanReversion(meanReversion) {
  const arCoefficient = meanReversion?.arCoefficient
  const halfLifeSessions = meanReversion?.halfLifeSessions
  return meanReversion?.isMeanReverting === true &&
    meanReversion?.decayMode === 'monotonic-decay' &&
    Number.isFinite(arCoefficient) &&
    arCoefficient > 0 &&
    arCoefficient < 1 &&
    Number.isFinite(halfLifeSessions) &&
    halfLifeSessions > 0
}

export function deriveAdaptiveWindowSpec({ tradingDaysPerYear, visibleRows }) {
  const prefixRows = Math.max(0, Math.floor(Number(visibleRows) || 0))
  const parsedTdpy = Number(tradingDaysPerYear)
  if (!Number.isFinite(parsedTdpy) || parsedTdpy <= 0) {
    return {
      mode: 'missing-input',
      source: 'missing-input:tradingDaysPerYear',
      tradingDaysPerYear: null,
      visibleRows: prefixRows,
      minimumRequiredRows: null,
      analysisWindowRows: null,
      ckGeometryRankWindowRows: null,
      empiricalDeviationWindowRows: null,
      meanReversionWindowRows: null,
      vixFixWindowRows: null,
      scenarioHorizonSessions: null,
      status: 'missing-input',
      missingInputs: ['tradingDaysPerYear'],
      causal: true,
      futureRowsUsed: false,
    }
  }
  const tdpy = Math.max(1, Math.floor(parsedTdpy))
  const minimumRequiredRows = Math.max(3, Math.ceil(Math.sqrt(tdpy)))
  const analysisWindowRows = prefixRows > 0
    ? Math.min(prefixRows, Math.max(minimumRequiredRows, Math.ceil(Math.sqrt(tdpy * prefixRows))))
    : 0
  const scenarioHorizonSessions = prefixRows > 0
    ? Math.max(1, Math.min(prefixRows, Math.ceil(Math.sqrt(prefixRows))))
    : null

  return {
    mode: 'adaptive-tdpy-visible-prefix',
    source: 'formula:sqrt(tradingDaysPerYear),sqrt(tradingDaysPerYear*visibleRows),sqrt(visibleRows)',
    tradingDaysPerYear: tdpy,
    visibleRows: prefixRows,
    minimumRequiredRows,
    analysisWindowRows,
    ckGeometryRankWindowRows: analysisWindowRows,
    empiricalDeviationWindowRows: analysisWindowRows,
    meanReversionWindowRows: analysisWindowRows,
    vixFixWindowRows: analysisWindowRows,
    scenarioHorizonSessions,
    status: 'formula-derived',
    missingInputs: [],
    causal: true,
    futureRowsUsed: false,
  }
}

export function empiricalDeviationStats(values, current) {
  const valid = Array.isArray(values) ? values.filter(Number.isFinite) : []
  if (!valid.length || !Number.isFinite(current)) return null

  const lowerCount = valid.filter((value) => value <= current).length
  const upperCount = valid.filter((value) => value >= current).length
  const lowerTail = lowerCount / valid.length
  const upperTail = upperCount / valid.length
  return {
    current,
    sampleSize: valid.length,
    percentilePct: lowerTail * 100,
    lowerTailPct: lowerTail * 100,
    upperTailPct: upperTail * 100,
    twoSidedTailPct: Math.min(1, 2 * Math.min(lowerTail, upperTail)) * 100,
    interpretation: 'empirical historical rank and tail share; not a probability of mean reversion',
  }
}

export function scoreFreshnessEvidence({ staleDays, totalRows, tradingDaysPerYear, minimumRequiredRows }) {
  if (![staleDays, totalRows, tradingDaysPerYear, minimumRequiredRows].every(Number.isFinite)) return null
  if (staleDays < 0 || totalRows < 0 || tradingDaysPerYear <= 0 || minimumRequiredRows <= 0) return null
  const freshnessScore = staleDays > 10 ? 0 : 5
  const evidenceRatio = totalRows / minimumRequiredRows
  const annualCoverage = totalRows / tradingDaysPerYear
  const evidenceDepthScore = Math.min(3, Math.max(0, Math.floor(Math.log2(Math.max(evidenceRatio, 1)))))
  const annualCoverageScore = Math.min(2, Math.max(0, Math.floor(Math.sqrt(annualCoverage))))
  return {
    score: freshnessScore + evidenceDepthScore + annualCoverageScore,
    freshnessScore,
    evidenceDepthScore,
    annualCoverageScore,
    staleThresholdDays: 10,
    evidenceRatio,
    annualCoverage,
  }
}

export function parseCsv(text) {
  return text.trim().split(/\r?\n/).slice(1).map((line) => {
    const [date, open, high, low, close, volume] = line.split(',')
    return { date, open: +open, high: +high, low: +low, close: +close, volume: +volume }
  })
    .filter((row) => row.date && [row.open, row.high, row.low, row.close, row.volume].every(Number.isFinite) && row.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
}

export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    fail(`cannot read ${path}: ${error.message}`)
  }
}

export function skipRecord(entry, reason, detail = {}) {
  return {
    symbol: entry.symbol,
    market: entry.market,
    source: entry.source ?? 'local csv',
    reason,
    ...detail,
  }
}

export function ageInDays(dateText) {
  const date = new Date(`${dateText}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return Number.POSITIVE_INFINITY
  return Math.floor((Date.now() - date.getTime()) / 86400000)
}

export function freshnessRecord(dataThrough, rows) {
  const staleDays = ageInDays(dataThrough)
  return {
    status: !Number.isFinite(staleDays) ? 'invalid-date' : staleDays > 10 ? 'stale' : 'current-enough-for-research',
    dataThrough,
    rows,
    staleDays: Number.isFinite(staleDays) ? staleDays : null,
    basis: 'calendar-days-from-latest-local-row',
    staleThresholdDays: 10,
  }
}

export function dataStateRecord(freshness) {
  if (freshness.status === 'invalid-date') return { status: 'invalid', reasons: ['latest-local-row-date-invalid'] }
  if (freshness.status === 'stale') return { status: 'stale', reasons: ['data-stale-over-10-calendar-days'] }
  if (freshness.status === 'historical-as-of-observation') {
    return {
      status: 'provisional',
      reasons: ['historical-visible-prefix-only; later-rows-corporate-actions-and-live-execution-state-not-consumed'],
    }
  }
  return {
    status: 'provisional',
    reasons: ['local-daily-ohlcv-path-only; corporate-actions-and-live-execution-state-not-verified'],
  }
}

export function summarizeFreshness(rows, { emptyStatus = 'no-data-ready-instruments', countKey = 'staleCandidates' } = {}) {
  if (!rows.length) {
    return { status: emptyStatus, basis: 'calendar-days-from-latest-local-row', staleThresholdDays: 10, [countKey]: 0 }
  }
  const dates = rows.map((row) => row.dataThrough).filter(Boolean).sort()
  const staleValues = rows.map((row) => row.staleDays).filter(Number.isFinite)
  const staleCount = rows.filter((row) => row.freshness.status !== 'current-enough-for-research').length
  return {
    status: staleCount > 0 ? 'contains-stale-or-invalid-data' : 'current-enough-for-research',
    oldestDataThrough: dates[0] ?? null,
    newestDataThrough: dates.at(-1) ?? null,
    maxStaleDays: staleValues.length ? Math.max(...staleValues) : null,
    basis: 'calendar-days-from-latest-local-row',
    staleThresholdDays: 10,
    [countKey]: staleCount,
  }
}

export function countReasons(rows) {
  const counts = {}
  for (const row of rows) counts[row.reason] = (counts[row.reason] ?? 0) + 1
  return counts
}

export function parseArgs(values, supported, booleanFlags) {
  const parsed = {}
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]
    if (!value.startsWith('--')) fail(`unexpected positional argument "${value}"`)
    const key = value.slice(2)
    if (!supported.has(key)) fail(`unknown option --${key}`)
    const next = values[i + 1]
    if (!next || next.startsWith('--')) {
      if (!booleanFlags.has(key)) fail(`missing value for --${key}`)
      parsed[key] = true
      continue
    }
    parsed[key] = next
    i += 1
  }
  return parsed
}

export function positiveIntArg(value, fallback, name) {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) fail(`invalid --${name} value "${value}", expected a positive integer`)
  return parsed
}

export function optionalPositiveIntArg(value, name) {
  return value === undefined ? null : positiveIntArg(value, null, name)
}

export function finiteArg(value, fallback, name, {
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
  minExclusive = false,
  maxExclusive = false,
} = {}) {
  if (value === undefined) return fallback
  const parsed = Number(value)
  const belowMin = minExclusive ? parsed <= min : parsed < min
  const aboveMax = maxExclusive ? parsed >= max : parsed > max
  if (!Number.isFinite(parsed) || belowMin || aboveMax) {
    const lower = Number.isFinite(min) ? `${minExclusive ? '(' : '['}${min}` : '(-inf'
    const upper = Number.isFinite(max) ? `${max}${maxExclusive ? ')' : ']'}` : 'inf)'
    fail(`invalid --${name} value "${value}", expected a finite number in ${lower}, ${upper}`)
  }
  return parsed
}

export function parseMarkets(value) {
  const parsed = [...new Set(String(value).split(',').map((item) => item.trim()).filter(Boolean))]
  if (!parsed.length) fail('market must contain A股 or 港股')
  const invalid = parsed.filter((market) => !SUPPORTED_MARKETS.has(market))
  if (invalid.length) fail(`unknown market "${invalid.join(',')}", expected A股, 港股, or A股,港股`)
  return parsed
}

export function enumArg(value, supported, name) {
  const normalized = String(value)
  if (!supported.has(normalized)) fail(`unknown ${name} "${normalized}", expected ${[...supported].join(' or ')}`)
  return normalized
}

export function booleanArg(value, fallback, name) {
  if (value === undefined) return fallback
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  fail(`invalid --${name} value "${value}", expected true or false`)
}

export function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.length > 0))]
}

export function resolveRootPath(root, target) { return resolve(root, String(target)) }
export function onOff(value) { return value ? 'on' : 'off' }
export function round(value, digits = 2) { const factor = 10 ** digits; return Math.round(value * factor) / factor }
export function nullableRound(value, digits = 2) { return Number.isFinite(value) ? round(value, digits) : null }
export function freshnessText(value) {
  if (value.status === 'no-data-ready-instruments' || value.status === 'no-local-csv-coverage') return value.status
  return `${value.status}, ${value.oldestDataThrough}..${value.newestDataThrough}, maxAge=${value.maxStaleDays ?? '?'}d`
}
export function reasonSummary(reasons) {
  const entries = Object.entries(reasons)
  return entries.length ? entries.map(([reason, count]) => `${reason}=${count}`).join(', ') : 'none'
}
export function fail(msg) { console.error(msg); process.exit(1) }
