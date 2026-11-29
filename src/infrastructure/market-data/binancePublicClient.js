import { normalizeBinanceKlines } from '../../domain/market-data/ohlcv.js'

export const SPOT_API_BASE = 'https://data-api.binance.vision'
export const FAPI_BASE = 'https://fapi.binance.com'
export const CRYPTO_INTERVALS = Object.freeze(['5m', '15m', '1h', '4h', '1d'])
export const CRYPTO_INTERVAL_MS = Object.freeze({
  '5m': 300000,
  '15m': 900000,
  '1h': 3600000,
  '4h': 14400000,
  '1d': 86400000,
})

const USDT_SYMBOL_RE = /^[A-Z0-9]{2,15}USDT$/

export function normalizeCryptoInterval(interval) {
  const raw = String(interval ?? '').trim()
  const mapped = raw === '1日' || raw === '1D' ? '1d' : raw.toLowerCase()
  if (!CRYPTO_INTERVALS.includes(mapped)) {
    throw codedError('INVALID_INTERVAL', `不支持的加密周期：${raw || '空'}`)
  }
  return mapped
}

export function normalizeBinanceUsdtSymbol(raw) {
  const cleaned = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replaceAll(/[/_\-\s]+/g, '')
  if (!USDT_SYMBOL_RE.test(cleaned)) {
    throw codedError('INVALID_SYMBOL', `无效的 Binance USDT 交易对：${String(raw ?? '').trim() || '空'}`)
  }
  return cleaned
}

export function isValidBinanceUsdtSymbol(raw) {
  try {
    normalizeBinanceUsdtSymbol(raw)
    return true
  } catch {
    return false
  }
}

export async function fetchBinanceSpotKlines({
  symbol,
  interval = '15m',
  limit = 300,
  signal,
  timeoutMs = 8000,
  fetchImpl = globalThis.fetch,
  now = Date.now,
} = {}) {
  const sym = normalizeBinanceUsdtSymbol(symbol)
  const intv = normalizeCryptoInterval(interval)
  const safeLimit = clampLimit(limit, 300, 1000)
  const url = `${SPOT_API_BASE}/api/v3/klines?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(intv)}&limit=${safeLimit}`
  const payload = await fetchJsonWithTimeout(url, { fetchImpl, signal, timeoutMs, label: 'Binance Spot Klines' })
  if (!Array.isArray(payload)) {
    throw codedError('INVALID_PAYLOAD', `Binance Spot 返回格式异常（${sym} ${intv}）`)
  }
  const rows = normalizeBinanceKlines(payload, { interval: intv })
  if (!rows.length) {
    throw codedError('EMPTY_KLINES', `Binance Spot 无有效 K 线（${sym} ${intv}）`)
  }
  return {
    symbol: sym,
    interval: intv,
    source: 'binance-spot-vision',
    rows,
    fetchedAt: new Date(now()).toISOString(),
  }
}

export async function fetchBinancePerpMarket({
  symbol,
  interval = '15m',
  klineLimit = 24,
  fundingLimit = 24,
  signal,
  timeoutMs = 5000,
  fetchImpl = globalThis.fetch,
  now = Date.now,
} = {}) {
  const sym = normalizeBinanceUsdtSymbol(symbol)
  const intv = normalizeCryptoInterval(interval)
  const safeKlineLimit = clampLimit(klineLimit, 24, 500)
  const safeFundingLimit = clampLimit(fundingLimit, 24, 100)

  const premiumUrl = `${FAPI_BASE}/fapi/v1/premiumIndex?symbol=${encodeURIComponent(sym)}`
  const fundingUrl = `${FAPI_BASE}/fapi/v1/fundingRate?symbol=${encodeURIComponent(sym)}&limit=${safeFundingLimit}`
  const klinesUrl = `${FAPI_BASE}/fapi/v1/klines?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(intv)}&limit=${safeKlineLimit}`

  const [premiumResult, fundingResult, klinesResult] = await Promise.allSettled([
    fetchJsonWithTimeout(premiumUrl, { fetchImpl, signal, timeoutMs, label: 'Binance Perp Premium' }),
    fetchJsonWithTimeout(fundingUrl, { fetchImpl, signal, timeoutMs, label: 'Binance Perp Funding' }),
    fetchJsonWithTimeout(klinesUrl, { fetchImpl, signal, timeoutMs, label: 'Binance Perp Klines' }),
  ])

  const errors = []
  let markPrice = null
  let indexPrice = null
  let fundingRate = null
  let nextFundingTime = null
  let basisBps = null

  if (premiumResult.status === 'fulfilled' && premiumResult.value && typeof premiumResult.value === 'object') {
    const p = premiumResult.value
    const mark = Number(p.markPrice)
    const index = Number(p.indexPrice)
    const rate = Number(p.lastFundingRate)
    const nextTime = Number(p.nextFundingTime)
    markPrice = Number.isFinite(mark) && mark > 0 ? mark : null
    indexPrice = Number.isFinite(index) && index > 0 ? index : null
    fundingRate = Number.isFinite(rate) ? rate : null
    nextFundingTime = Number.isFinite(nextTime) && nextTime > 0 ? nextTime : null
    if (markPrice !== null && indexPrice !== null && indexPrice > 0) {
      basisBps = ((markPrice - indexPrice) / indexPrice) * 10000
    }
  } else {
    errors.push(errorMessage(premiumResult, 'premiumIndex unavailable'))
  }

  let fundingHistory = []
  if (fundingResult.status === 'fulfilled' && Array.isArray(fundingResult.value)) {
    fundingHistory = fundingResult.value
      .map((entry) => ({
        fundingTime: Number(entry?.fundingTime),
        fundingRate: Number(entry?.fundingRate),
        markPrice: Number(entry?.markPrice),
      }))
      .filter((entry) => Number.isFinite(entry.fundingTime) && Number.isFinite(entry.fundingRate))
      .sort((a, b) => a.fundingTime - b.fundingTime)
    if (fundingRate === null && fundingHistory.length) {
      fundingRate = fundingHistory.at(-1).fundingRate
    }
  } else {
    errors.push(errorMessage(fundingResult, 'fundingRate unavailable'))
  }

  let perpRows = []
  let perpTwap = null
  if (klinesResult.status === 'fulfilled' && Array.isArray(klinesResult.value)) {
    perpRows = normalizeBinanceKlines(klinesResult.value, { interval: intv })
    const lastPerp = perpRows.at(-1)
    if (lastPerp) {
      perpTwap = (lastPerp.high + lastPerp.low + lastPerp.close) / 3
    }
  } else {
    errors.push(errorMessage(klinesResult, 'perp klines unavailable'))
  }

  const available = markPrice !== null || fundingRate !== null || fundingHistory.length > 0 || perpRows.length > 0
  return {
    available,
    perpSource: available ? 'binance-fapi' : 'unavailable',
    symbol: sym,
    interval: intv,
    fundingRate,
    fundingHistory,
    nextFundingTime,
    markPrice,
    indexPrice,
    basisBps,
    perpTwap,
    perpRows,
    fetchedAt: new Date(now()).toISOString(),
    errors,
  }
}

export async function fetchBinanceCryptoMarket({
  symbol,
  interval = '15m',
  limit = 300,
  signal,
  spotTimeoutMs = 8000,
  perpTimeoutMs = 5000,
  fetchImpl = globalThis.fetch,
  now = Date.now,
} = {}) {
  const sym = normalizeBinanceUsdtSymbol(symbol)
  const intv = normalizeCryptoInterval(interval)

  const [spotResult, perpResult] = await Promise.allSettled([
    fetchBinanceSpotKlines({ symbol: sym, interval: intv, limit, signal, timeoutMs: spotTimeoutMs, fetchImpl, now }),
    fetchBinancePerpMarket({ symbol: sym, interval: intv, signal, timeoutMs: perpTimeoutMs, fetchImpl, now }),
  ])

  if (spotResult.status === 'rejected') {
    throw spotResult.reason
  }

  const spot = spotResult.value
  const perp =
    perpResult.status === 'fulfilled'
      ? perpResult.value
      : {
          available: false,
          perpSource: 'unavailable',
          symbol: sym,
          interval: intv,
          fundingRate: null,
          fundingHistory: [],
          nextFundingTime: null,
          markPrice: null,
          indexPrice: null,
          basisBps: null,
          perpTwap: null,
          perpRows: [],
          fetchedAt: new Date(now()).toISOString(),
          errors: [errorMessage(perpResult, 'perp fetch failed')],
        }

  const lastSpot = spot.rows.at(-1)
  const spotTwap = lastSpot ? (lastSpot.high + lastSpot.low + lastSpot.close) / 3 : null

  return {
    symbol: spot.symbol,
    interval: spot.interval,
    spotSource: spot.source,
    rows: spot.rows,
    fetchedAt: spot.fetchedAt,
    spotTwap,
    perp,
  }
}

async function fetchJsonWithTimeout(url, { fetchImpl, signal, timeoutMs, label }) {
  if (typeof fetchImpl !== 'function') {
    throw codedError('FETCH_UNAVAILABLE', '当前环境不支持 fetch')
  }
  if (signal?.aborted) {
    throw abortError('请求已取消')
  }

  const controller = new AbortController()
  let timedOut = false
  const onAbort = () => controller.abort(signal.reason ?? abortError('请求已取消'))
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort(codedError('TIMEOUT', `${label} 请求超时 (${timeoutMs}ms)`))
        }, timeoutMs)
      : null

  try {
    const response = await fetchImpl(url, { signal: controller.signal })
    if (!response || !response.ok) {
      throw codedError('HTTP_ERROR', `${label} HTTP ${response?.status ?? 'error'}`)
    }
    return await response.json()
  } catch (error) {
    if (timedOut) {
      throw codedError('TIMEOUT', `${label} 请求超时 (${timeoutMs}ms)`)
    }
    throw error
  } finally {
    if (timer !== null) clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

function clampLimit(value, fallbackLimit, maxLimit) {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n) || n < 1) return fallbackLimit
  return Math.min(maxLimit, n)
}

function errorMessage(settled, fallbackMsg) {
  if (settled.status === 'rejected') return settled.reason?.message || fallbackMsg
  return fallbackMsg
}

function codedError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function abortError(message) {
  const error = new Error(message)
  error.name = 'AbortError'
  error.code = 'ABORTED'
  return error
}
