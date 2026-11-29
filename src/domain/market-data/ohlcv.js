import { csvParse } from 'd3-dsv'

export const btcHistorySource = {
  id: 'auto-BTCUSDT-1d',
  label: 'Bitcoin',
  symbol: 'BTCUSDT',
  interval: '1日',
  market: '加密',
  source: 'Binance public klines',
  url: '/data/BTCUSDT-1d.csv',
}

export const marketSamples = [
  btcHistorySource,

  // ── 美股 ──
  {
    id: 'us-spy-1d',
    label: 'SPY',
    symbol: 'SPY',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/SPY-1d.csv',
  },
  {
    id: 'us-qqq-1d',
    label: 'QQQ',
    symbol: 'QQQ',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/QQQ-1d.csv',
  },
  {
    id: 'us-aapl-1d',
    label: 'AAPL',
    symbol: 'AAPL',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/AAPL-1d.csv',
  },
  {
    id: 'us-msft-1d',
    label: 'MSFT',
    symbol: 'MSFT',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/MSFT-1d.csv',
  },
  {
    id: 'us-goog-1d',
    label: 'GOOG',
    symbol: 'GOOG',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/GOOG-1d.csv',
  },
  {
    id: 'us-amzn-1d',
    label: 'AMZN',
    symbol: 'AMZN',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/AMZN-1d.csv',
  },
  {
    id: 'us-meta-1d',
    label: 'META',
    symbol: 'META',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/META-1d.csv',
  },
  {
    id: 'us-avgo-1d',
    label: 'AVGO',
    symbol: 'AVGO',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/AVGO-1d.csv',
  },
  {
    id: 'us-nvda-1d',
    label: 'NVDA',
    symbol: 'NVDA',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/NVDA-1d.csv',
  },
  {
    id: 'us-tsla-1d',
    label: 'TSLA',
    symbol: 'TSLA',
    interval: '1日',
    source: 'Nasdaq / AkShare adjusted / Alpha Vantage',
    url: '/data/TSLA-1d.csv',
  },

  // ── 港股 ──
  {
    id: 'hk-0700-1d',
    label: '腾讯',
    symbol: '0700.HK',
    interval: '1日',
    source: 'AkShare adjusted / Tencent adjusted',
    url: '/data/0700_HK-1d.csv',
  },
  {
    id: 'hk-9988-1d',
    label: '阿里巴巴',
    symbol: '9988.HK',
    interval: '1日',
    source: 'AkShare adjusted / Tencent adjusted',
    url: '/data/9988_HK-1d.csv',
  },
  {
    id: 'hk-1810-1d',
    label: '小米',
    symbol: '1810.HK',
    interval: '1日',
    source: 'AkShare adjusted / Tencent adjusted',
    url: '/data/1810_HK-1d.csv',
  },
  {
    id: 'hk-3690-1d',
    label: '美团',
    symbol: '3690.HK',
    interval: '1日',
    source: 'AkShare adjusted / Tencent adjusted',
    url: '/data/3690_HK-1d.csv',
  },
  {
    id: 'hk-1211-1d',
    label: '比亚迪',
    symbol: '1211.HK',
    interval: '1日',
    source: 'AkShare adjusted / Tencent adjusted',
    url: '/data/1211_HK-1d.csv',
  },

  // ── A股 ──
  {
    id: 'cn-600519-1d',
    label: '贵州茅台',
    symbol: '600519',
    interval: '1日',
    source: 'BaoStock / AkShare',
    url: '/data/600519-1d.csv',
  },
  {
    id: 'cn-002594-1d',
    label: '比亚迪',
    symbol: '002594',
    interval: '1日',
    source: 'BaoStock / AkShare',
    url: '/data/002594-1d.csv',
  },
  {
    id: 'cn-300750-1d',
    label: '宁德时代',
    symbol: '300750',
    interval: '1日',
    source: 'BaoStock / AkShare',
    url: '/data/300750-1d.csv',
  },
  {
    id: 'cn-601899-1d',
    label: '紫金矿业',
    symbol: '601899',
    interval: '1日',
    source: 'BaoStock / AkShare',
    url: '/data/601899-1d.csv',
  },
  {
    id: 'cn-300308-1d',
    label: '中际旭创',
    symbol: '300308',
    interval: '1日',
    source: 'BaoStock / AkShare',
    url: '/data/300308-1d.csv',
  },
  {
    id: 'cn-688256-1d',
    label: '寒武纪',
    symbol: '688256',
    interval: '1日',
    source: 'BaoStock / AkShare',
    url: '/data/688256-1d.csv',
  },
]

export function parseCsvText(text, options = {}) {
  const trimmed = String(text ?? '').trim()
  if (!trimmed) return []
  const firstLine = trimmed.split(/\r?\n/, 1)[0]
  if (/^\d/.test(firstLine) && firstLine.split(',').length >= 6) return parseBinanceKlines(trimmed, options)
  return parseOhlcv(csvParse(trimmed), options)
}

export function parseBinanceKlines(text, options = {}) {
  const parsed = String(text ?? '')
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const cols = line.split(',')
      const timestamp = normalizeEpochMs(Number(cols[0]))
      return {
        date: Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : '',
        timestamp,
        open: numberValue(cols[1]),
        high: numberValue(cols[2]),
        low: numberValue(cols[3]),
        close: numberValue(cols[4]),
        volume: numberValue(cols[5]),
      }
    })
    .filter(isValidOhlcv)
    .sort((a, b) => a.timestamp - b.timestamp)
  return formatSeriesDates(parsed, options, false)
}

export function normalizeBinanceKlines(klines, options = {}) {
  if (!Array.isArray(klines)) return []
  const byTimestamp = new Map()
  for (const cols of klines) {
    if (!Array.isArray(cols) || cols.length < 6) continue
    const timestamp = normalizeEpochMs(Number(cols[0]))
    const rawCloseTime = Number(cols[6])
    const closeTime = Number.isFinite(rawCloseTime) ? normalizeEpochMs(rawCloseTime) : Number.NaN
    const quoteVolume = numberValue(cols[7])
    const row = {
      date: Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : '',
      timestamp,
      open: numberValue(cols[1]),
      high: numberValue(cols[2]),
      low: numberValue(cols[3]),
      close: numberValue(cols[4]),
      volume: numberValue(cols[5]),
      ...(Number.isFinite(closeTime) && closeTime > timestamp ? { closeTime } : {}),
      ...(Number.isFinite(quoteVolume) && quoteVolume >= 0 ? { amount: quoteVolume } : {}),
    }
    if (!isValidOhlcv(row)) continue
    byTimestamp.set(timestamp, row)
  }
  const sorted = [...byTimestamp.values()].sort((a, b) => a.timestamp - b.timestamp)
  return formatSeriesDates(sorted, options, false)
}

export function parseOhlcv(rows, options = {}) {
  let hasExplicitTimeOfDay = false
  const parsed = rows
    .map((row) => {
      const rawDate = pick(row, ['date', 'time', 'datetime', 'timestamp', 'Date', 'Time', 'Datetime'])
      if (hasTimeOfDayToken(rawDate)) hasExplicitTimeOfDay = true
      const timestamp = parseTimestamp(rawDate)
      const amountKey = ['amount', 'Amount', '成交额'].find((key) => Object.hasOwn(row, key))
      return {
        date: Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : String(rawDate ?? ''),
        timestamp,
        open: numberValue(pick(row, ['open', 'Open', 'o'])),
        high: numberValue(pick(row, ['high', 'High', 'h'])),
        low: numberValue(pick(row, ['low', 'Low', 'l'])),
        close: numberValue(pick(row, ['close', 'Close', 'c', 'adj close', 'Adj Close'])),
        volume: numberValue(pick(row, ['volume', 'Volume', 'vol', 'v'])),
        // Optional notional is research input; a declared empty column stays missing.
        ...(amountKey ? { amount: numberValue(row[amountKey]) } : {}),
      }
    })
    .filter(isValidOhlcv)
    .sort((a, b) => a.timestamp - b.timestamp)
  return formatSeriesDates(parsed, options, hasExplicitTimeOfDay)
}

/**
 * Detect the characteristic failure mode where a data pipeline replaces every
 * opening price with the closing price. Real markets can print doji candles, so
 * only rows with a non-zero intraday range count toward the signal.
 */
export function assessOhlcvQuality(rows, { minimumRangedRows = 20, maximumFlatBodyRatio = 0.98 } = {}) {
  const samples = Array.isArray(rows) ? rows.filter(isQualityOhlcv).sort((a, b) => rowTime(a) - rowTime(b)) : []
  const rangedRows = samples.filter((row) => row.high > row.low)
  const flatBodyRows = rangedRows.filter((row) => row.open === row.close)
  const flatBodyRatio = rangedRows.length ? flatBodyRows.length / rangedRows.length : 0
  const duplicateRows = samples.length - new Set(samples.map((row) => rowTime(row))).size
  const corporateActionBreaks = []
  const commonSplitRatios = [0.1, 0.2, 0.25, 1 / 3, 0.5, 2, 3, 4, 5, 10]
  for (let index = 1; index < samples.length; index++) {
    const previous = samples[index - 1]
    const current = samples[index]
    const overnightRatio = current.open / previous.close
    const splitRatio = commonSplitRatios.find((candidate) => Math.abs(overnightRatio / candidate - 1) <= 0.015)
    if (splitRatio) {
      corporateActionBreaks.push({
        date: current.date,
        overnightRatio,
        splitRatio,
      })
    }
  }

  return {
    rows: samples.length,
    rangedRows: rangedRows.length,
    flatBodyRows: flatBodyRows.length,
    flatBodyRatio,
    duplicateRows,
    corporateActionBreaks,
    suspectedSyntheticOpen: rangedRows.length >= minimumRangedRows && flatBodyRatio >= maximumFlatBodyRatio,
  }
}

function rowTime(row) {
  return Number.isFinite(row.timestamp) ? row.timestamp : new Date(row.date).getTime()
}

function isQualityOhlcv(row) {
  return (
    row.date &&
    Number.isFinite(rowTime(row)) &&
    [row.open, row.high, row.low, row.close].every((value) => Number.isFinite(value) && value > 0) &&
    row.high >= Math.max(row.open, row.close) &&
    row.low <= Math.min(row.open, row.close) &&
    Number.isFinite(row.volume) &&
    row.volume >= 0
  )
}

function pick(row, keys) {
  const key = keys.find((candidate) => row[candidate] !== undefined)
  return key ? row[key] : undefined
}

function numberValue(value) {
  const raw = String(value ?? '')
    .trim()
    .replaceAll(',', '')
  return raw ? Number(raw) : Number.NaN
}

function normalizeEpochMs(numeric) {
  if (!Number.isFinite(numeric)) return Number.NaN
  if (numeric > 9999999999999) return Math.floor(numeric / 1000)
  return numeric
}

function hasTimeOfDayToken(value) {
  if (typeof value !== 'string') return false
  const raw = value.trim()
  return /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(raw)
}

function resolveIsIntraday(rows, options = {}, hasExplicitTimeOfDay = false) {
  const rawInterval = options?.interval
  if (rawInterval !== undefined && rawInterval !== null && String(rawInterval).trim() !== '') {
    const normalized = String(rawInterval).trim()
    if (['1d', '1D', 'D', 'day', 'daily', '1日'].includes(normalized)) return false
    if (/^([1-9]\d*)(m|h)?$/i.test(normalized)) return true
  }
  if (!rows.length) return false
  if (hasExplicitTimeOfDay) return true
  if (rows.some((row) => ((row.timestamp % 86400000) + 86400000) % 86400000 !== 0)) return true
  for (let i = 1; i < rows.length; i += 1) {
    const delta = rows[i].timestamp - rows[i - 1].timestamp
    if (delta > 0 && delta < 86400000) return true
  }
  return false
}

function formatSeriesDates(rows, options = {}, hasExplicitTimeOfDay = false) {
  const isIntraday = resolveIsIntraday(rows, options, hasExplicitTimeOfDay)
  return rows.map((row) => ({
    ...row,
    date: isIntraday ? new Date(row.timestamp).toISOString() : new Date(row.timestamp).toISOString().slice(0, 10),
  }))
}

function parseTimestamp(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return Number.NaN
  const numeric = Number(raw)
  if (Number.isFinite(numeric)) {
    if (numeric > 9999999999999) return Math.floor(numeric / 1000)
    if (numeric > 1000000000000) return numeric
    if (numeric > 1000000000) return numeric * 1000
  }
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(raw)) {
    return Date.parse(`${raw.replace(' ', 'T')}Z`)
  }
  return new Date(raw).getTime()
}

function isValidOhlcv(row) {
  return (
    row.date &&
    Number.isFinite(row.timestamp) &&
    [row.open, row.high, row.low, row.close].every((value) => Number.isFinite(value) && value > 0) &&
    row.high >= Math.max(row.open, row.close) &&
    row.low <= Math.min(row.open, row.close) &&
    Number.isFinite(row.volume) &&
    row.volume >= 0
  )
}
