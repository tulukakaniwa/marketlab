import { getCurrentScope, onScopeDispose, shallowRef } from 'vue'
import { loadMarketCsv } from '../data/generated/market-csv-index.js'
import { parseCsvText } from '../domain/market-data/ohlcv.js'
import { inferTdpy } from '../domain/market-data/tdpy.js'
import {
  CRYPTO_INTERVALS,
  fetchBinanceCryptoMarket,
  isValidBinanceUsdtSymbol,
  normalizeBinanceUsdtSymbol,
  normalizeCryptoInterval,
} from '../infrastructure/market-data/binancePublicClient.js'
import { persistedRef } from './usePersisted.js'

export { CRYPTO_INTERVALS }

export const CRYPTO_PRESET_PAIRS = Object.freeze([
  Object.freeze({ symbol: 'BTCUSDT', label: 'Bitcoin' }),
  Object.freeze({ symbol: 'ETHUSDT', label: 'Ethereum' }),
  Object.freeze({ symbol: 'SOLUSDT', label: 'Solana' }),
  Object.freeze({ symbol: 'BNBUSDT', label: 'BNB' }),
  Object.freeze({ symbol: 'XRPUSDT', label: 'XRP' }),
  Object.freeze({ symbol: 'DOGEUSDT', label: 'Dogecoin' }),
  Object.freeze({ symbol: 'ADAUSDT', label: 'Cardano' }),
  Object.freeze({ symbol: 'AVAXUSDT', label: 'Avalanche' }),
  Object.freeze({ symbol: 'LINKUSDT', label: 'Chainlink' }),
  Object.freeze({ symbol: 'DOTUSDT', label: 'Polkadot' }),
  Object.freeze({ symbol: 'UNIUSDT', label: 'Uniswap' }),
  Object.freeze({ symbol: 'AAVEUSDT', label: 'Aave' }),
])

const PRESET_LABEL_MAP = new Map(CRYPTO_PRESET_PAIRS.map((pair) => [pair.symbol, pair.label]))

export function useCryptoMarketFeed({
  data,
  getWasAtTail = () => false,
  onTailPollApplied = () => {},
  fetchImpl = null,
  now = Date.now,
  baseUrl = import.meta.env?.BASE_URL ?? '/',
} = {}) {
  const resolveFetch = () => fetchImpl ?? globalThis.fetch
  const interval = persistedRef('lab.intradayInterval.v1', '1d')
  if (!CRYPTO_INTERVALS.includes(interval.value)) interval.value = '1d'
  const autoPoll = persistedRef('lab.cryptoAutoPoll.v1', false)
  autoPoll.value = Boolean(autoPoll.value)
  const pollMs = persistedRef('lab.cryptoPollMs.v1', 15000)
  pollMs.value = clampPollMs(pollMs.value)

  const state = shallowRef(createEmptyFeedState(interval.value))
  let ticket = 0
  let abortController = null
  let pollTimer = null
  let manifestCache = null
  let disposed = false

  function clearPollTimer() {
    if (pollTimer === null) return
    clearTimeout(pollTimer)
    pollTimer = null
  }

  function schedulePollIfEnabled() {
    clearPollTimer()
    if (disposed || !autoPoll.value) {
      if (state.value.nextPollAt !== null) state.value = { ...state.value, nextPollAt: null }
      return
    }
    const source = data.source.value
    if (inferTdpy(source).basis !== 'crypto' || !source?.symbol) return
    const delay = clampPollMs(pollMs.value)
    state.value = { ...state.value, nextPollAt: new Date(now() + delay).toISOString() }
    pollTimer = setTimeout(() => {
      pollTimer = null
      if (!disposed && autoPoll.value) refreshCryptoFeed()
    }, delay)
  }

  async function loadStaticFallback(symbol, intv, signal) {
    if (intv === '1d') {
      const csvText = await loadMarketCsv(`/data/${symbol}-1d.csv`)
      const rows = csvText ? parseCsvText(csvText, { interval: '1d' }) : []
      return rows.length ? { rows, spotSource: 'bundled-csv', perp: null } : null
    }
    const doFetch = resolveFetch()
    if (typeof doFetch !== 'function') return null
    if (!manifestCache) {
      const res = await doFetch(`${normalizeBaseUrl(baseUrl)}data/crypto-intraday/manifest.json`, { signal }).catch(
        () => null,
      )
      const parsed = res?.ok ? await res.json().catch(() => null) : null
      if (parsed?.entries) manifestCache = parsed
    }
    const entry = manifestCache?.entries?.[`${symbol}:${intv}`]
    if (!entry?.file) return null
    const res = await doFetch(`${normalizeBaseUrl(baseUrl)}data/crypto-intraday/${entry.file}`, { signal })
    if (!res?.ok) return null
    const payload = await res.json()
    const rows = Array.isArray(payload?.bars) ? payload.bars : []
    return rows.length ? { rows, spotSource: 'static-intraday-json', perp: payload?.perp ?? null } : null
  }

  async function loadCryptoMarket({
    symbol,
    interval: nextInterval = interval.value,
    preferLive = true,
    isPoll = false,
  } = {}) {
    let sym, intv
    try {
      sym = normalizeBinanceUsdtSymbol(symbol)
      intv = normalizeCryptoInterval(nextInterval)
    } catch (err) {
      state.value = { ...state.value, status: 'error', error: err.message }
      data.error.value = { message: err.message, kind: 'parse' }
      return null
    }

    interval.value = intv
    clearPollTimer()
    data.cancelPendingLoad?.()
    abortController?.abort()
    const currentTicket = ++ticket
    const controller = new AbortController()
    abortController = controller
    const sourceId = `crypto-${sym}-${intv}`
    const wasAtTail = Boolean(isPoll && getWasAtTail())

    state.value = { ...state.value, status: 'loading', symbol: sym, interval: intv, error: '' }
    if (!isPoll) {
      data.loading.value = true
      data.loadingSampleId.value = sourceId
      data.error.value = null
    }

    try {
      let fallbackReason = '已切换静态兜底'
      if (preferLive) {
        try {
          const market = await fetchBinanceCryptoMarket({
            symbol: sym,
            interval: intv,
            limit: 300,
            signal: controller.signal,
            fetchImpl: resolveFetch(),
            now,
          })
          if (disposed || currentTicket !== ticket) return null
          const sourceMeta = buildSourceMeta(sourceId, sym, intv, 'Binance public spot')
          if (wasAtTail) onTailPollApplied(market.rows.at(-1)?.date ?? '', sourceMeta)
          data.applyRows(market.rows, sourceMeta)
          state.value = {
            ...createEmptyFeedState(intv),
            status: 'ready',
            mode: 'live',
            symbol: sym,
            interval: intv,
            spotSource: market.spotSource,
            perpSource: market.perp.perpSource,
            fundingRate: market.perp.fundingRate,
            fundingHistory: market.perp.fundingHistory,
            nextFundingTime: market.perp.nextFundingTime,
            markPrice: market.perp.markPrice,
            indexPrice: market.perp.indexPrice,
            basisBps: market.perp.basisBps,
            perpTwap: market.perp.perpTwap,
            spotTwap: market.spotTwap,
            lastUpdatedAt: market.fetchedAt,
          }
          schedulePollIfEnabled()
          return state.value
        } catch (liveErr) {
          if (disposed || currentTicket !== ticket) return null
          fallbackReason = liveErr?.message || 'Binance 实时接口不可达'
        }
      }

      const fallback = await loadStaticFallback(sym, intv, controller.signal).catch((fbErr) => {
        fallbackReason = `${fallbackReason} (${fbErr?.message || 'fallback failed'})`
        return null
      })
      if (disposed || currentTicket !== ticket) return null
      if (fallback) {
        const label = fallback.spotSource === 'bundled-csv' ? '内置日线 CSV 兜底' : '静态日内样本兜底'
        const sourceMeta = buildSourceMeta(sourceId, sym, intv, label)
        if (wasAtTail) onTailPollApplied(fallback.rows.at(-1)?.date ?? '', sourceMeta)
        data.applyRows(fallback.rows, sourceMeta)
        const lastBar = fallback.rows.at(-1)
        state.value = {
          ...createEmptyFeedState(intv),
          status: 'ready',
          mode: 'fallback',
          symbol: sym,
          interval: intv,
          spotSource: fallback.spotSource,
          perpSource: fallback.perp ? 'static-fallback' : 'unavailable',
          fundingRate: fallback.perp?.fundingRate ?? null,
          fundingHistory: fallback.perp?.fundingHistory ?? [],
          nextFundingTime: fallback.perp?.nextFundingTime ?? null,
          markPrice: fallback.perp?.markPrice ?? null,
          indexPrice: fallback.perp?.indexPrice ?? null,
          basisBps: fallback.perp?.basisBps ?? null,
          perpTwap: fallback.perp?.perpTwap ?? null,
          spotTwap: fallback.perp?.spotTwap ?? (lastBar ? (lastBar.high + lastBar.low + lastBar.close) / 3 : null),
          lastUpdatedAt: new Date(now()).toISOString(),
          fallbackReason,
        }
        schedulePollIfEnabled()
        return state.value
      }

      const message = `${sym} ${intv} 实时加载失败且无本地兜底：${fallbackReason}`
      state.value = {
        ...createEmptyFeedState(intv),
        status: 'error',
        mode: 'fallback',
        symbol: sym,
        interval: intv,
        fallbackReason,
        error: message,
      }
      data.error.value = { message, kind: 'network', sample: buildSourceMeta(sourceId, sym, intv, 'Binance') }
      return state.value
    } finally {
      if (currentTicket === ticket) {
        data.loading.value = false
        data.loadingSampleId.value = ''
      }
    }
  }

  function setIntradayInterval(nextInterval) {
    let intv
    try {
      intv = normalizeCryptoInterval(nextInterval)
    } catch (err) {
      state.value = { ...state.value, status: 'error', error: err.message }
      return Promise.resolve(null)
    }
    interval.value = intv
    const source = data.source.value
    const activeSymbol =
      source?.symbol && inferTdpy(source).basis === 'crypto'
        ? source.symbol
        : state.value.status === 'loading'
          ? state.value.symbol
          : null
    if (activeSymbol && isValidBinanceUsdtSymbol(activeSymbol)) {
      return loadCryptoMarket({ symbol: activeSymbol, interval: intv })
    }
    return Promise.resolve(null)
  }

  function loadCustomCryptoPair(rawSymbol, nextInterval = interval.value) {
    return loadCryptoMarket({ symbol: rawSymbol, interval: nextInterval })
  }

  function refreshCryptoFeed({ preferLive = true } = {}) {
    const source = data.source.value
    const sym = source?.symbol || state.value.symbol
    if (!sym || inferTdpy(source).basis !== 'crypto' || !isValidBinanceUsdtSymbol(sym)) return Promise.resolve(null)
    return loadCryptoMarket({ symbol: sym, interval: interval.value, preferLive, isPoll: true })
  }

  function setAutoPoll(enabled, nextPollMs) {
    autoPoll.value = Boolean(enabled)
    if (nextPollMs !== undefined) pollMs.value = clampPollMs(nextPollMs)
    schedulePollIfEnabled()
  }

  function syncStaticSource(source) {
    clearPollTimer()
    abortController?.abort()
    ticket += 1
    data.loading.value = false
    data.loadingSampleId.value = ''
    if (!source || inferTdpy(source).basis !== 'crypto') {
      state.value = createEmptyFeedState(interval.value)
      return
    }
    let intv
    try {
      intv = normalizeCryptoInterval(source.interval ?? source.timeframe ?? '1d')
    } catch {
      intv = '1d'
    }
    interval.value = intv
    state.value = {
      ...createEmptyFeedState(intv),
      status: 'ready',
      mode: 'static',
      symbol: String(source.symbol ?? '').toUpperCase(),
      interval: intv,
      spotSource: source.url ? 'bundled-csv' : 'none',
      perpSource: 'unavailable',
      lastUpdatedAt: new Date(now()).toISOString(),
    }
    schedulePollIfEnabled()
  }

  function dispose() {
    disposed = true
    ticket += 1
    clearPollTimer()
    abortController?.abort()
    data.loading.value = false
    data.loadingSampleId.value = ''
  }

  if (getCurrentScope()) onScopeDispose(dispose)

  return {
    presets: CRYPTO_PRESET_PAIRS,
    intervals: CRYPTO_INTERVALS,
    interval,
    autoPoll,
    pollMs,
    state,
    loadCryptoMarket,
    loadCustomCryptoPair,
    setIntradayInterval,
    refreshCryptoFeed,
    setAutoPoll,
    syncStaticSource,
    dispose,
  }
}

function buildSourceMeta(id, symbol, interval, source) {
  return { id, symbol, label: PRESET_LABEL_MAP.get(symbol) ?? symbol, market: '加密', interval, source }
}

function createEmptyFeedState(interval = '1d') {
  return {
    status: 'idle',
    mode: 'static',
    symbol: '',
    interval,
    spotSource: 'none',
    perpSource: 'unavailable',
    fundingRate: null,
    fundingHistory: [],
    nextFundingTime: null,
    markPrice: null,
    indexPrice: null,
    basisBps: null,
    perpTwap: null,
    spotTwap: null,
    lastUpdatedAt: null,
    nextPollAt: null,
    fallbackReason: '',
    error: '',
  }
}

function normalizeBaseUrl(base) {
  const raw = String(base ?? '/')
  return raw.endsWith('/') ? raw : `${raw}/`
}

function clampPollMs(value) {
  const n = Math.round(Number(value))
  return Number.isFinite(n) ? Math.max(5000, Math.min(300000, n)) : 15000
}
