import { buildBinancePerpPayload, buildBinanceSpotKlinesPayload, generateIntradayOhlcv } from './e2eFixtures.mjs'

const INTERVAL_MINUTES = Object.freeze({
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '1h': 60,
  '4h': 240,
  '1d': 1440,
})

function symbolSeedPrice(symbol) {
  if (symbol.startsWith('BTC')) return 64_000
  if (symbol.startsWith('ETH')) return 3_200
  if (symbol.startsWith('SOL')) return 145
  let hash = 0
  for (let i = 0; i < symbol.length; i += 1) hash = (hash * 31 + symbol.charCodeAt(i)) % 900
  return 10 + hash * 0.25
}

function symbolPatternAndFunding(symbol) {
  if (symbol.startsWith('ETH')) return { pattern: 'short-pin-sniper', fundingRate: 0.00045 }
  if (symbol.startsWith('DOGE')) return { pattern: 'downside-squeeze', fundingRate: 0.00025 }
  return { pattern: 'pin-sniper', fundingRate: -0.00022 }
}

const CORS_HEADERS = [
  { name: 'Access-Control-Allow-Origin', value: '*' },
  { name: 'Access-Control-Allow-Methods', value: 'GET, OPTIONS' },
  { name: 'Access-Control-Allow-Headers', value: '*' },
  { name: 'Content-Type', value: 'application/json; charset=utf-8' },
]

export async function installBinanceCdpMock(cdp, { mode = 'live' } = {}) {
  let currentMode = mode
  const requests = []

  const onPaused = async (params) => {
    const { requestId, request } = params
    try {
      if (request?.method === 'OPTIONS') {
        await cdp.send('Fetch.fulfillRequest', {
          requestId,
          responseCode: 204,
          responseHeaders: CORS_HEADERS,
          body: '',
        })
        return
      }

      const reqUrl = new URL(request.url)
      const symbol = (reqUrl.searchParams.get('symbol') || 'BTCUSDT').toUpperCase()
      const interval = reqUrl.searchParams.get('interval') || '15m'
      const limit = Math.min(300, Math.max(40, Number(reqUrl.searchParams.get('limit')) || 120))
      requests.push({ host: reqUrl.host, pathname: reqUrl.pathname, symbol, interval, limit })

      if (currentMode === 'offline') {
        await cdp.send('Fetch.failRequest', { requestId, errorReason: 'Failed' })
        return
      }

      const intervalMinutes = INTERVAL_MINUTES[interval] ?? 15
      const stepMs = intervalMinutes * 60_000
      const { pattern, fundingRate } = symbolPatternAndFunding(symbol)
      const { rows } = generateIntradayOhlcv({
        symbol,
        intervalMinutes,
        count: limit,
        basePrice: symbolSeedPrice(symbol),
        pattern,
      })

      let payload
      if (reqUrl.host.includes('data-api.binance.vision')) {
        payload = buildBinanceSpotKlinesPayload(rows, stepMs)
      } else {
        const perp = buildBinancePerpPayload({ symbol, rows, stepMs, fundingRate })
        if (reqUrl.pathname.includes('premiumIndex')) payload = perp.premiumIndex
        else if (reqUrl.pathname.includes('fundingRate')) payload = perp.fundingRate
        else payload = perp.klines
      }

      const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64')
      await cdp.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: CORS_HEADERS,
        body,
      })
    } catch {
      try {
        await cdp.send('Fetch.failRequest', { requestId, errorReason: 'Failed' })
      } catch {
        // session already closed
      }
    }
  }

  const off = cdp.onEvent('Fetch.requestPaused', onPaused)
  await cdp.send('Fetch.enable', {
    patterns: [
      { urlPattern: '*data-api.binance.vision*', requestStage: 'Request' },
      { urlPattern: '*fapi.binance.com*', requestStage: 'Request' },
    ],
  })

  return {
    requests,
    getMode: () => currentMode,
    setMode(nextMode) {
      currentMode = nextMode
    },
    clearRequests() {
      requests.length = 0
    },
    async dispose() {
      off()
      try {
        await cdp.send('Fetch.disable')
      } catch {
        // ignore if closed
      }
    },
  }
}
