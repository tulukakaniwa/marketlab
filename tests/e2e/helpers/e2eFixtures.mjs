import { ref } from 'vue'

const MINUTE_MS = 60_000

/**
 * Deterministic synthetic OHLCV generator supporting intraday UTC ISO timestamps
 * and daily YYYY-MM-DD strings across multiple market microstructure regimes.
 */
export function generateIntradayOhlcv({
  symbol = 'BTCUSDT',
  intervalMinutes = 15,
  count = 160,
  startIso = '2026-03-01T00:00:00.000Z',
  basePrice = 60_000,
  amplitude = 0.018,
  pattern = 'mean-reverting',
  barShape = null,
  saltOffset = 0,
} = {}) {
  const startMs = Date.parse(startIso)
  const stepMs = intervalMinutes * MINUTE_MS
  const isDaily = intervalMinutes >= 1440
  const rows = []
  let prevClose = basePrice

  for (let i = 0; i < count; i += 1) {
    const ts = startMs + i * stepMs
    const date = isDaily ? new Date(ts).toISOString().slice(0, 10) : new Date(ts).toISOString()
    const phase = (i / 18) * Math.PI * 2
    let targetClose = basePrice * (1 + amplitude * Math.sin(phase) * Math.exp(-((i % 24) / 40)))
    let lowMult = 0.996
    let highMult = 1.004
    let volMult = 1 + 0.35 * Math.cos((i / 96) * Math.PI * 2)
    if (barShape) {
      ;[targetClose, lowMult, highMult, volMult] = barShape(i, basePrice, prevClose)
    } else if (pattern === 'pin-sniper') {
      targetClose = basePrice * (1 + 0.008 * Math.sin(i * 0.55))
      if (i >= count - 23 && i <= count - 18) {
        targetClose = basePrice * 1.006
        lowMult = 0.998
        highMult = 1.002
        volMult = 2.6
      } else if (i === count - 17) {
        targetClose = basePrice * 0.982
        lowMult = 0.998
        volMult = 0.3
      } else if (i === count - 16) {
        targetClose = basePrice * 0.958
        lowMult = 0.998
        volMult = 0.3
      } else if (i === count - 15) {
        targetClose = basePrice * 0.9675
        lowMult = 0.982
        highMult = 1.001
        volMult = 1.8
      } else if (i > count - 15 && i < count - 4) {
        const progress = (i - (count - 15)) / 11
        targetClose = basePrice * (0.9675 + 0.0385 * progress)
      }
    } else if (pattern === 'squeeze-breakout') {
      if (i < count - 12) {
        targetClose = basePrice * (1 + 0.0012 * Math.sin(i * 0.6))
        lowMult = 0.999
        highMult = 1.001
        volMult = 0.55
      } else if (i === count - 12) {
        targetClose = basePrice * 1.038
        highMult = 1.006
        volMult = 2.9
      } else {
        targetClose = basePrice * (1.038 + (i - (count - 12)) * 0.006)
        volMult = 1.9
      }
    } else if (pattern === 'lp-range') {
      targetClose = basePrice * (1 + 0.003 * Math.sin(i * 0.45))
      lowMult = 0.9985
      highMult = 1.0015
      volMult = 1.4
    } else if (pattern === 'waterfall') {
      const jitter = 1 + 0.002 * (i % 2 === 0 ? 1 : -1)
      targetClose = basePrice * Math.pow(0.991, i) * jitter
      lowMult = 0.988
      highMult = 1.002
      volMult = 2.1
    } else if (pattern === 'uptrend') {
      const jitter = 1 + 0.0012 * (i % 2 === 0 ? 1 : -1)
      targetClose = basePrice * Math.pow(1.0035, i) * jitter
      lowMult = 0.997
      highMult = 1.006
      volMult = 1.35
    } else if (pattern === 'damped-reversion') {
      const k = i % 20
      targetClose = basePrice * (1 - 0.035 * Math.pow(0.78, k))
      lowMult = 0.996
      highMult = 1.004
      volMult = 1.2
    }

    const open = i === 0 ? basePrice : prevClose
    const row = makeOhlcvRow({
      symbol,
      date,
      ts,
      open,
      targetClose,
      lowMult,
      highMult,
      volMult,
      salt: (i * 17 + saltOffset) % 31,
    })
    rows.push(row)
    prevClose = row.close
  }

  const csvText = rowsToCsv(rows)
  const binanceRows = rows.map(
    (r) =>
      `${r.timestamp},${r.open},${r.high},${r.low},${r.close},${r.volume},${r.timestamp + stepMs - 1},${r.amount},42,60,30,0`,
  )
  return {
    rows,
    csvText,
    binanceKlinesCsv: binanceRows.join('\n'),
    binanceKlinesJson: buildBinanceSpotKlinesPayload(rows, stepMs),
  }
}

function makeOhlcvRow({ symbol, date, ts, open, targetClose, lowMult, highMult, volMult, salt }) {
  const close = Number(targetClose.toFixed(4))
  const high = Number(Math.max(Math.max(open, close) * highMult, open, close).toFixed(4))
  const low = Number(Math.min(Math.min(open, close) * lowMult, open, close).toFixed(4))
  const volume = Number((120 * volMult + salt).toFixed(4))
  return { symbol, date, timestamp: ts, open, high, low, close, volume, amount: Number((close * volume).toFixed(2)) }
}

export function rowsToCsv(rows) {
  const header = 'date,open,high,low,close,volume,amount'
  return [
    header,
    ...rows.map((r) => `${r.date},${r.open},${r.high},${r.low},${r.close},${r.volume},${r.amount ?? 0}`),
  ].join('\n')
}

export async function importRowsToStore(store, rows, labelOrOpts = 'BTCUSDT-15m') {
  const parts = typeof labelOrOpts === 'string' ? labelOrOpts.split('-') : null
  const opts = parts
    ? { symbol: parts.slice(0, -1).join('-') || parts[0], interval: parts.length > 1 ? parts.at(-1) : '15m' }
    : { ...labelOrOpts }
  const symbol = String(opts.symbol || 'BTCUSDT').trim()
  const interval = String(opts.interval || (String(rows?.[0]?.date ?? '').includes('T') ? '15m' : '1日')).trim()
  const id = opts.id || `e2e-${symbol}-${interval}`
  const url = opts.url || `/__e2e-fixture__/${id}.csv`
  const csvText = rowsToCsv(rows)
  const prevFetch = globalThis.fetch
  globalThis.fetch = async (reqUrl, init) => {
    if (String(reqUrl).includes(url)) return { ok: true, status: 200, text: async () => csvText }
    if (typeof prevFetch === 'function') return prevFetch(reqUrl, init)
    throw new Error(`Unexpected fetch in importRowsToStore: ${reqUrl}`)
  }
  try {
    await store.selectSample({ id, symbol, label: opts.label || symbol, market: opts.market ?? '加密', interval, url })
  } finally {
    globalThis.fetch = prevFetch
  }
}

export const PIN_SIGNAL_BASE = Object.freeze({
  side: 'buy',
  leg: 'pin-sniper',
  legLabel: '插针狙击',
  signalClose: 60000,
  stopPrice: 58800,
  targetPrice: 62000,
  atr: 0.015,
  horizonSessions: 12,
})

export const LP_HYBRID_BASE = Object.freeze({
  markPrice: 3000,
  utc24hVwap: 3000,
  funding8hVwap: 3000,
  deltaLow: 2920,
  deltaHigh: 3080,
  feeCarryPerBar: 0.0003,
  fundingCarryPerBar: 0.00005,
  curvatureBleedPerBar: 0.00018,
})

export function createMockFeedData() {
  const rows = ref([])
  const source = ref(null)
  const loading = ref(false)
  const loadingSampleId = ref('')
  const error = ref(null)
  const cursor = ref(0)
  return {
    rows,
    source,
    loading,
    loadingSampleId,
    error,
    cursor,
    applyRows(nextRows, nextSource) {
      rows.value = nextRows
      source.value = nextSource
      cursor.value = Math.max(0, nextRows.length - 1)
    },
  }
}

export function createBinanceFetchMock({
  symbol = 'BTCUSDT',
  intervalMinutes = 15,
  interval = '15m',
  count = 48,
  basePrice = 60_000,
  fundingRate = 0.00018,
  failLive = false,
  failPerp = false,
} = {}) {
  const { rows, csvText } = generateIntradayOhlcv({ symbol, intervalMinutes, count, basePrice })
  const spotPayload = buildBinanceSpotKlinesPayload(rows, intervalMinutes * MINUTE_MS)
  const perpPayload = buildBinancePerpPayload({ symbol, rows, fundingRate, stepMs: intervalMinutes * MINUTE_MS })
  const manifest = { entries: { [`${symbol}:${interval}`]: { symbol, interval, file: `${symbol}-${interval}.json` } } }
  const fallbackJson = {
    bars: rows,
    perp: {
      fundingRate,
      markPrice: Number(perpPayload.premiumIndex.markPrice),
      indexPrice: Number(perpPayload.premiumIndex.indexPrice),
    },
  }
  const fetchFn = async (url) => {
    const u = String(url)
    if (u.includes('crypto-intraday/manifest.json')) return { ok: true, status: 200, json: async () => manifest }
    if (u.includes('crypto-intraday/')) return { ok: true, status: 200, json: async () => fallbackJson }
    if (u.includes('fapi.binance.com')) {
      if (failLive || failPerp) throw new Error('Perp unavailable')
      if (u.includes('premiumIndex')) return { ok: true, status: 200, json: async () => perpPayload.premiumIndex }
      if (u.includes('fundingRate')) return { ok: true, status: 200, json: async () => perpPayload.fundingRate }
      return { ok: true, status: 200, json: async () => perpPayload.klines }
    }
    if (u.includes('binance')) {
      if (failLive) throw new Error('Spot unavailable')
      return { ok: true, status: 200, json: async () => spotPayload }
    }
    return { ok: true, status: 200, text: async () => csvText }
  }
  return { fetchFn, rows, csvText, spotPayload, perpPayload }
}

export function buildBinanceSpotKlinesPayload(rows, stepMs = 15 * MINUTE_MS) {
  return rows.map((r) => {
    const a = r.amount ?? r.close * r.volume
    return [
      r.timestamp,
      `${r.open}`,
      `${r.high}`,
      `${r.low}`,
      `${r.close}`,
      `${r.volume}`,
      r.timestamp + stepMs - 1,
      `${a}`,
      100,
      `${r.volume * 0.52}`,
      `${a * 0.52}`,
      '0',
    ]
  })
}

export function buildBinancePerpPayload({
  symbol = 'BTCUSDT',
  rows = [],
  fundingRate = 0.00018,
  basisSpread = 0.0012,
  stepMs = 15 * MINUTE_MS,
} = {}) {
  const last = rows.at(-1) ?? { close: 60_000, timestamp: Date.parse('2026-03-02T00:00:00.000Z') }
  const indexPrice = last.close
  const markPrice = Number((indexPrice * (1 + basisSpread)).toFixed(4))
  const fr = (fundingTime) => ({ symbol, fundingTime, fundingRate: String(fundingRate), markPrice: String(markPrice) })
  return {
    klines: buildBinanceSpotKlinesPayload(
      rows.map((r) => ({ ...r, close: Number((r.close * (1 + basisSpread)).toFixed(4)) })),
      stepMs,
    ),
    premiumIndex: {
      symbol,
      markPrice: String(markPrice),
      indexPrice: String(indexPrice),
      estimatedSettlePrice: String(indexPrice),
      lastFundingRate: String(fundingRate),
      nextFundingTime: last.timestamp + 8 * 3600 * 1000,
      interestRate: '0.00010000',
      time: last.timestamp,
    },
    fundingRate: [fr(last.timestamp - 8 * 3600 * 1000), fr(last.timestamp)],
  }
}

export function buildNetCarryInput(overrides = {}) {
  return {
    cycleStartPrice: 60_000,
    targetPrice: 60_900,
    side: 'long',
    cumulativeFundingProxy: 0.002,
    fundingPositionSide: 'short',
    recoveryNotionalBasis: '1x-spot',
    fundingNotionalBasis: '1x-spot',
    fundingHorizonHours: 8,
    comparisonHorizon: {
      sessions: 32,
      sessionDurationHours: 0.25,
      sessionCalendarId: 'crypto-utc',
      source: 'test',
      availableAt: '2026-03-01T08:00:00.000Z',
    },
    ...overrides,
  }
}

export function buildMockImpactOverlayNodes({
  targetPrice = 2000,
  lpIntensity = 0.92,
  gammaIntensity = 0.88,
  availableAt = '2026-03-01T12:00:00.000Z',
} = {}) {
  return {
    status: 'ready',
    nodes: [
      {
        id: 'lp:Mint:-198000:-197800',
        kind: 'lp',
        sourceKind: 'lp',
        action: 'Mint',
        price: targetPrice,
        lowerPrice: targetPrice * 0.996,
        upperPrice: targetPrice * 1.004,
        rawValue: '85000000000000000000',
        intensity: lpIntensity,
        availableAt,
      },
      {
        id: `options:ETH-27MAR26-${Math.round(targetPrice)}-P`,
        kind: 'options',
        sourceKind: 'options',
        price: targetPrice * 1.001,
        lowerPrice: targetPrice * 1.001,
        upperPrice: targetPrice * 1.001,
        rawValue: 4200,
        gamma: 0.0042,
        intensity: gammaIntensity,
        availableAt,
      },
    ],
  }
}

export function buildMockImpactBundles({ availableAt = '2026-03-01T00:30:00.000Z', strikePrice = 2000 } = {}) {
  const evTime = new Date(Date.parse(availableAt) - 5 * MINUTE_MS).toISOString()
  const pool = { token0: { symbol: 'USDC', decimals: 6 }, token1: { symbol: 'WETH', decimals: 18 }, baseTokenIndex: 1 }
  const event = {
    type: 'Mint',
    eventTime: evTime,
    transactionHash: '0x01',
    logIndex: 0,
    liquidityDeltaRaw: '200000000000000',
    tickLower: 200290,
    tickUpper: 200310,
  }
  const tradeRow = {
    id: 'opt-1',
    quality: 'ready',
    observedTradeValid: true,
    instrumentName: `ETH-27MAR26-${strikePrice}-P`,
    tradeTime: evTime,
    tickerTime: evTime,
    expiry: '2026-03-27T08:00:00.000Z',
    strikePriceUsd: strikePrice,
    amountEth: 5,
    openInterestEth: 120,
  }
  return {
    lp: { status: 'ready', availableAt, pool, actions: [{ event }] },
    options: { status: 'ready', summary: { availableAt }, tradeRows: [tradeRow] },
  }
}

const CANONICAL_INTERVALS = { 1: '1m', 5: '5m', 15: '15m', 30: '30m', 60: '1h', 240: '4h', 1440: '1d' }

function diversifiedBarShape(i, idx, basePrice, prevClose) {
  const shift = (idx * 7) % 30
  if (idx % 3 === 0) {
    const cyc = (i + shift) % 55
    if (cyc < 22) return [basePrice * (1 + 0.0012 * Math.sin(i * 0.6 + idx)), 0.999, 1.001, 0.55]
    if (cyc === 22) return [prevClose * 1.035, 0.996, 1.006, 2.8]
    return cyc < 36 ? [prevClose * 1.005, 0.996, 1.004, 1.8] : [prevClose * 0.993, 0.996, 1.004, 1.4]
  }
  if (idx % 3 === 1) {
    const cyc = (i + shift) % 56
    if (cyc >= 24 && cyc <= 29) return [basePrice * 1.006, 0.998, 1.002, 2.6]
    if (cyc === 30) return [basePrice * 0.982, 0.998, 1.004, 0.3]
    if (cyc === 31) return [basePrice * 0.958, 0.998, 1.004, 0.3]
    if (cyc === 32) return [basePrice * 0.9675, 0.982, 1.001, 1.8]
    if (cyc > 32 && cyc <= 44) return [basePrice * (0.9675 + (0.04 * (cyc - 32)) / 12), 0.996, 1.004, 1.2]
    return [basePrice * (1 + 0.008 * Math.sin((i + idx) * 0.55)), 0.996, 1.004, 1.1]
  }
  const amp = 0.018 + (idx % 4) * 0.005
  return [basePrice * (1 + amp * Math.sin(((i + idx * 7) / 18) * Math.PI * 2)), 0.996, 1.004, 1.1]
}

const DEFAULT_CRYPTO_SYMBOLS =
  'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,ADAUSDT,DOGEUSDT,AVAXUSDT,LINKUSDT,DOTUSDT,LTCUSDT,UNIUSDT'.split(',')

export function generateCryptoUniverse({
  symbols = DEFAULT_CRYPTO_SYMBOLS,
  intervalMinutes = 60,
  count = 120,
  startIso = '2026-03-01T00:00:00.000Z',
  tradingDaysPerYear = 365,
} = {}) {
  const barsPerYear = tradingDaysPerYear * Math.max(1, Math.round(1440 / intervalMinutes))
  const interval =
    CANONICAL_INTERVALS[intervalMinutes] ??
    (intervalMinutes >= 60 && intervalMinutes % 60 === 0 ? `${intervalMinutes / 60}h` : `${intervalMinutes}m`)
  return symbols.map((symbol, idx) => ({
    symbol,
    label: symbol,
    market: '加密',
    interval,
    tradingDaysPerYear,
    barsPerYear,
    rows: generateIntradayOhlcv({
      symbol,
      intervalMinutes,
      count,
      startIso,
      basePrice: 25 * (idx + 1),
      barShape: (i, base, prev) => diversifiedBarShape(i, idx, base, prev),
      saltOffset: idx * 13,
    }).rows,
  }))
}
