import { toVelaBars, toVelaTimeframe } from './velaResearchAdapter.js'

export const MARKETLAB_PROVIDER_ID = 'marketlab'
const MARKETLAB_PREFIX_RE = /^(?:market[-_]?lab):/i

export function stripMarketLabPrefix(ticker) {
  return String(ticker || '')
    .replace(MARKETLAB_PREFIX_RE, '')
    .trim()
}

export const VELA_CRYPTO_TIMEFRAMES = Object.freeze(['5', '15', '60', '240', '1D'])
export const VELA_EQUITY_TIMEFRAMES = Object.freeze(['1D'])

const TIMEFRAME_TO_INTERVAL = Object.freeze({
  5: '5m',
  15: '15m',
  60: '1h',
  240: '4h',
  '1D': '1d',
  D: '1d',
})

export function fromVelaTimeframe(timeframe) {
  const key = String(timeframe ?? '1D').trim()
  if (TIMEFRAME_TO_INTERVAL[key]) return TIMEFRAME_TO_INTERVAL[key]
  const upper = key.toUpperCase()
  if (TIMEFRAME_TO_INTERVAL[upper]) return TIMEFRAME_TO_INTERVAL[upper]
  const mins = Number(key)
  if (Number.isFinite(mins) && mins > 0) {
    if (mins % 60 === 0 && mins >= 60) return `${mins / 60}h`
    return `${mins}m`
  }
  return '1d'
}

export function allowedVelaTimeframes(source) {
  return source?.market === '加密' ? VELA_CRYPTO_TIMEFRAMES : VELA_EQUITY_TIMEFRAMES
}

/**
 * Idiomatic @luxalgo/vela DataProvider adapter backed by Market Lab's active store/catalog.
 * Translates Vela canonical timeframes ('5'|'15'|'60'|'240'|'1D') and symbol metadata.
 */
export function createMarketLabDataProvider(getSnapshot) {
  const resolveSnapshot = typeof getSnapshot === 'function' ? getSnapshot : () => ({})
  return {
    info() {
      return {
        name: MARKETLAB_PROVIDER_ID,
        displayName: 'Market Lab',
        supportedTimeframes: [...VELA_CRYPTO_TIMEFRAMES],
        capabilities: { enumerate: true, stream: false, symbolInfo: true },
      }
    },
    async listSymbols() {
      const snap = resolveSnapshot()
      const catalog = Array.isArray(snap?.symbols) ? snap.symbols : []
      const seen = new Set()
      const out = []
      for (const item of catalog) {
        const ticker = stripMarketLabPrefix(item?.ticker ?? item?.symbol ?? '')
        if (!ticker) continue
        const key = ticker.toUpperCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push({
          ticker,
          symbol: ticker,
          description: item.label || item.name || ticker,
          type: item.market === '加密' ? 'crypto' : 'stock',
          exchange: item.market || 'Market Lab',
          provider: MARKETLAB_PROVIDER_ID,
        })
      }
      return out
    },
    async getSymbolInfo(ticker) {
      const snap = resolveSnapshot()
      const active = snap?.source
      const symbol = stripMarketLabPrefix(ticker || active?.symbol || 'LOCAL') || 'LOCAL'
      const matched = Array.isArray(snap?.symbols)
        ? snap.symbols.find(
            (item) => stripMarketLabPrefix(item?.ticker ?? item?.symbol ?? '').toUpperCase() === symbol.toUpperCase(),
          )
        : null
      const marketLabel = matched?.market ?? (active?.symbol === symbol ? active?.market : null)
      const isCrypto = marketLabel === '加密' || /USDT$/i.test(symbol)
      return {
        ticker: symbol,
        symbol,
        description: matched?.label || active?.label || symbol,
        type: isCrypto ? 'crypto' : 'stock',
        exchange: marketLabel || 'Market Lab',
        timezone: isCrypto ? 'Etc/UTC' : 'Asia/Shanghai',
        pricescale: 100,
        minmov: 1,
      }
    },
    async getBars(ticker, timeframe) {
      const normalizedTicker = stripMarketLabPrefix(ticker)
      const snap = resolveSnapshot()
      const rows = Array.isArray(snap?.rows) ? snap.rows : []
      const activeTf = toVelaTimeframe(snap?.interval ?? snap?.source?.interval ?? snap?.source?.timeframe ?? '1d')
      const targetTf = toVelaTimeframe(fromVelaTimeframe(timeframe))
      if (
        snap?.onFetchBars &&
        ((normalizedTicker && normalizedTicker !== snap?.source?.symbol) || targetTf !== activeTf)
      ) {
        const fetched = await snap.onFetchBars({
          symbol: normalizedTicker || snap?.source?.symbol,
          interval: fromVelaTimeframe(timeframe),
        })
        if (Array.isArray(fetched) && fetched.length) return toVelaBars(fetched)
      }
      return toVelaBars(rows)
    },
  }
}
