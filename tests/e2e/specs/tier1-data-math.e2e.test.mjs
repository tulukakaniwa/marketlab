import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertFinite,
  createIsolatedPinia,
  hasRepoFile,
  requireApi,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  buildBinanceSpotKlinesPayload,
  buildNetCarryInput,
  createBinanceFetchMock,
  createMockFeedData,
  generateIntradayOhlcv,
  importRowsToStore,
} from '../helpers/e2eFixtures.mjs'

const BINANCE = 'src/infrastructure/market-data/binancePublicClient.js'
const FEED = 'src/composables/useCryptoMarketFeed.js'
const STORE = 'src/stores/labStore.js'
const OHLCV = 'src/domain/market-data/ohlcv.js'
const TDPY = 'src/domain/market-data/tdpy.js'
const COST = 'src/domain/market-data/cost.js'
const MICRO = 'src/domain/market-data/intradayMicrostructure.js'
const OPTS = 'src/domain/formulas/options.js'
const DBO = 'src/domain/formulas/deltaBandOperators.js'
const CORE = 'src/domain/formulas/core.js'
const SH = 'src/domain/formulas/shortHold.js'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Tier 1 — F1: Binance Public Spot & Perp/Funding Client', () => {
  it('fetches Binance Spot klines across 5m/15m/1h/4h/1d intervals', async () => {
    const fetchSpot = await requireApi(BINANCE, 'fetchBinanceSpotKlines', 'F1')
    const pairs = Object.entries({ '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440 })
    for (const [interval, mins] of pairs) {
      const fetchMock = vi.fn(createBinanceFetchMock({ intervalMinutes: mins, interval, count: 16 }).fetchFn)
      const res = await fetchSpot({ symbol: 'BTCUSDT', interval, limit: 16, fetchImpl: fetchMock })
      expect(String(fetchMock.mock.calls[0][0])).toContain('data-api.binance.vision/api/v3/klines')
      expect(res.rows.length).toBe(16)
      assertFinite(res.rows[0].close, `close-${interval}`)
    }
  })
  it('fetches Binance Perp klines, premiumIndex, and fundingRate from fapi.binance.com', async () => {
    const fetchPerp = await requireApi(BINANCE, 'fetchBinancePerpMarket', 'F1')
    const fetchMock = vi.fn(createBinanceFetchMock({ intervalMinutes: 15, count: 12, fundingRate: 0.00025 }).fetchFn)
    const result = await fetchPerp({ symbol: 'BTCUSDT', interval: '15m', klineLimit: 12, fetchImpl: fetchMock })
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('fapi.binance.com'))).toBe(true)
    expect(result.fundingRate).toBeCloseTo(0.00025, 6)
    expect(result.markPrice).toBeGreaterThan(0)
  })
  it('normalizes Spot klines timestamps without collapsing same-day intraday bars', async () => {
    const fetchSpot = await requireApi(BINANCE, 'fetchBinanceSpotKlines', 'F1')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 24, startIso: '2026-03-01T00:00:00.000Z' })
    const payload = buildBinanceSpotKlinesPayload(rows, 15 * 60_000)
    const mock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => payload })
    const res = await fetchSpot({ symbol: 'ETHUSDT', interval: '15m', limit: 24, fetchImpl: mock })
    expect(new Set(res.rows.map((b) => b.date)).size).toBe(24)
    expect(res.rows[0].date).toMatch(/^2026-03-01T00:00:00/)
  })
  it('enforces zero-fetch domain boundary at runtime across core domain modules', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Domain module attempted network fetch')
    })
    vi.stubGlobal('fetch', fetchSpy)
    const [tdpyMod, ohlcvMod, costMod, optsMod] = await Promise.all([
      requireRepoModule(TDPY, 'F1'),
      requireRepoModule(OHLCV, 'F1'),
      requireRepoModule(COST, 'F1'),
      requireRepoModule(OPTS, 'F1'),
    ])
    const { rows, csvText } = generateIntradayOhlcv({ intervalMinutes: 15, count: 40 })
    ohlcvMod.parseCsvText(csvText)
    tdpyMod.inferTdpy({ symbol: 'BTCUSDT', market: '加密' })
    costMod.buildMarketStatePath(rows, 35040)
    optsMod.getDeltaBands({
      entryPrice: 60000,
      formulaHorizonSessions: 12,
      iv: 0.6,
      deltaSlope: 0.5,
      tradingDaysPerYear: 35040,
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })
  it('canonicalizes lowercase/spaced custom USDT symbols in Spot client requests', async () => {
    const fetchSpot = await requireApi(BINANCE, 'fetchBinanceSpotKlines', 'F1')
    const mock = vi.fn(
      createBinanceFetchMock({ symbol: 'DOGEUSDT', intervalMinutes: 60, count: 10, basePrice: 0.2 }).fetchFn,
    )
    await fetchSpot({ symbol: ' dogeusdt ', interval: '1h', limit: 10, fetchImpl: mock })
    expect(String(mock.mock.calls[0][0])).toContain('symbol=DOGEUSDT')
  })
})

describe('Tier 1 — F2: Presets, Custom USDT Pair & Offline Fallback + Provenance', () => {
  it('loads live Spot + Perp data and populates live provenance envelope', async () => {
    const useFeed = await requireApi(FEED, 'useCryptoMarketFeed', 'F2')
    const data = createMockFeedData()
    const { fetchFn } = createBinanceFetchMock({
      symbol: 'BTCUSDT',
      intervalMinutes: 15,
      count: 48,
      fundingRate: 0.00015,
    })
    const state = await useFeed({ data, fetchImpl: vi.fn(fetchFn) }).loadCryptoMarket({
      symbol: 'BTCUSDT',
      interval: '15m',
    })
    expect(state.mode).toBe('live')
    expect(data.rows.value.length).toBe(48)
    assertFinite(state.fundingRate, 'fundingRate')
  })
  it('supports switching preset crypto pairs and loading arbitrary custom USDT pairs via labStore', async () => {
    createIsolatedPinia()
    const { fetchFn } = createBinanceFetchMock({ symbol: 'PEPEUSDT', intervalMinutes: 15, count: 40, basePrice: 0.25 })
    vi.stubGlobal('fetch', vi.fn(fetchFn))
    const store = (await requireRepoModule(STORE, 'F2')).useLabStore()
    await requireExport(store, 'loadCustomCryptoPair', 'F2-labStore')('PEPEUSDT', '15m')
    expect(store.source?.symbol).toBe('PEPEUSDT')
    expect(store.rows.length).toBe(40)
    expect(store.cryptoFeedState?.mode).toBe('live')
  })
  it('automatically falls back to public/data static intraday sample when Binance API fails', async () => {
    const useFeed = await requireApi(FEED, 'useCryptoMarketFeed', 'F2')
    const data = createMockFeedData()
    const { fetchFn } = createBinanceFetchMock({ symbol: 'BTCUSDT', intervalMinutes: 15, count: 48, failLive: true })
    const state = await useFeed({ data, fetchImpl: vi.fn(fetchFn) }).loadCryptoMarket({
      symbol: 'BTCUSDT',
      interval: '15m',
    })
    expect(state.mode).toBe('fallback')
    expect(state.fallbackReason).toBeTruthy()
    expect(data.rows.value.length).toBe(48)
  })
  it('ships static intraday fallback JSON datasets under public/data/crypto-intraday/', () => {
    expect(hasRepoFile('public/data/crypto-intraday/manifest.json')).toBe(true)
    expect(hasRepoFile('public/data/crypto-intraday/BTCUSDT-15m.json')).toBe(true)
    expect(hasRepoFile('public/data/crypto-intraday/ETHUSDT-15m.json')).toBe(true)
  })
  it('supports manual refresh and auto-poll toggle without timer leaks', async () => {
    vi.useFakeTimers()
    createIsolatedPinia()
    const fetchMock = vi.fn(createBinanceFetchMock({ symbol: 'BTCUSDT', intervalMinutes: 15, count: 32 }).fetchFn)
    vi.stubGlobal('fetch', fetchMock)
    const store = (await requireRepoModule(STORE, 'F2')).useLabStore()
    await store.loadCustomCryptoPair('BTCUSDT', '15m')
    const beforeRefresh = fetchMock.mock.calls.length
    await store.refreshCryptoFeed()
    const afterRefresh = fetchMock.mock.calls.length
    expect(afterRefresh).toBeGreaterThan(beforeRefresh)
    store.setCryptoAutoPoll(true, 1000)
    store.setCryptoAutoPoll(false)
    await vi.advanceTimersByTimeAsync(3500)
    expect(fetchMock.mock.calls.length).toBe(afterRefresh)
  })
})

describe('Tier 1 — F3: Intraday ISO Timestamps, Bar Duration & Equity Compatibility', () => {
  it('preserves full UTC ISO timestamps in parseOhlcv for intraday bars', async () => {
    const ohlcv = await requireRepoModule(OHLCV, 'F3')
    const { csvText } = generateIntradayOhlcv({ intervalMinutes: 15, count: 16, startIso: '2026-03-01T00:00:00.000Z' })
    const parsed = ohlcv.parseCsvText(csvText)
    expect(parsed[0].date).toBe('2026-03-01T00:00:00.000Z')
    expect(parsed[1].date).toBe('2026-03-01T00:15:00.000Z')
    expect(new Set(parsed.map((r) => r.date)).size).toBe(16)
  })
  it('preserves YYYY-MM-DD format for 1d daily CSV compatibility', async () => {
    const ohlcv = await requireRepoModule(OHLCV, 'F3')
    const parsed = ohlcv.parseCsvText(generateIntradayOhlcv({ intervalMinutes: 1440, count: 10 }).csvText)
    expect(parsed[0].date).toBe('2026-03-01')
    expect(parsed[1].date).toBe('2026-03-02')
  })
  it('scales final bar regime background duration by intraday interval in velaResearchAdapter', async () => {
    const adapter = await requireRepoModule('src/infrastructure/charting/velaResearchAdapter.js', 'F3')
    const costPath = (await requireRepoModule(COST, 'F3')).buildCostPath(
      generateIntradayOhlcv({ count: 30 }).rows,
      null,
      35040,
    )
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 30 })
    const out = adapter.buildVelaHostOutput({
      rows,
      markers: [],
      costPath,
      overlays: { regime: true },
      interval: '15m',
    })
    expect(out.backgrounds.at(-1).to - out.backgrounds.at(-1).from).toBe(15 * 60_000)
  })
  it('resolves intraday completedBarTime cleanly when explicit closeTime is supplied', async () => {
    const timeMod = await requireRepoModule('src/domain/market-impact/impactChartTime.js', 'F3')
    const row = { date: '2026-03-01T00:00:00.000Z', closeTime: '2026-03-01T00:15:00.000Z', close: 2000 }
    const res = timeMod.completedBarTime(row, { timeframe: '15m', interval: '15m' })
    expect(res.reason).toBeNull()
    expect(res.time).toBe(Date.parse('2026-03-01T00:15:00.000Z'))
  })
  it('resolves same-day intraday observationDate lookups accurately in labStore', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule(STORE, 'F3')).useLabStore()
    await importRowsToStore(store, generateIntradayOhlcv({ intervalMinutes: 15, count: 24 }).rows)
    store.setObservationDate('2026-03-01T02:30:00.000Z')
    expect(store.cursor).toBe(10)
    expect(store.observationDate).toBe('2026-03-01T02:30:00.000Z')
    expect(store.effectiveBarsPerYear).toBe(35040)
  })
})

describe('Tier 1 — F4: barsPerYear Time-Scale Unification', () => {
  it('computes exact Crypto 365 barsPerYear across 1m/5m/15m/1h/4h/1d', async () => {
    const resolve = await requireApi(TDPY, 'resolveBarsPerYear', 'F4')
    const map = { '1m': 525600, '5m': 105120, '15m': 35040, '1h': 8760, '4h': 2190, '1d': 365 }
    for (const [interval, bars] of Object.entries(map)) {
      expect(resolve({ sample: { symbol: 'BTCUSDT', market: '加密' }, interval }).barsPerYear).toBe(bars)
    }
  })
  it('computes exact US/HK/CN intraday barsPerYear and preserves daily defaults', async () => {
    const resolve = await requireApi(TDPY, 'resolveBarsPerYear', 'F4')
    expect(resolve({ sample: { symbol: 'AAPL', market: '美股' }, interval: '1d' }).barsPerYear).toBe(252)
    expect(resolve({ sample: { symbol: 'AAPL', market: '美股' }, interval: '15m' }).barsPerYear).toBe(6552)
    expect(resolve({ sample: { symbol: '0700.HK', market: '港股' }, interval: '15m' }).barsPerYear).toBe(5324)
    expect(resolve({ sample: { symbol: '600519', market: 'A股' }, interval: '15m' }).barsPerYear).toBe(3872)
  })
  it('keeps GetDelta bands scale-invariant when H_bars / barsPerYear is constant', async () => {
    const opts = await requireRepoModule(OPTS, 'F4')
    const base = { entryPrice: 60000, iv: 0.65, deltaSlope: 0.5 }
    const d1 = opts.getDeltaBands({ ...base, formulaHorizonSessions: 1, tradingDaysPerYear: 365 })
    const h24 = opts.getDeltaBands({ ...base, formulaHorizonSessions: 24, tradingDaysPerYear: 8760 })
    expect(h24.wave).toBeCloseTo(d1.wave, 12)
    expect(h24.long.low).toBeCloseTo(d1.long.low, 8)
  })
  it('annualizes marketState annualVol and deviationScore periodVol using barsPerYear', async () => {
    const costMod = await requireRepoModule(COST, 'F4')
    const coreMod = await requireRepoModule(CORE, 'F4')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 60 })
    const s15m = costMod.buildMarketState(rows, 35040)
    expect(s15m.annualVol / costMod.buildMarketState(rows, 365).annualVol).toBeCloseTo(Math.sqrt(96), 8)
    const dArgs = {
      costDistance: -0.02,
      annualVol: s15m.annualVol,
      formulaHorizonSessions: 8,
      tradingDaysPerYear: 35040,
    }
    expect(coreMod.deviationScore(dArgs).periodVol).toBeCloseTo(s15m.annualVol * Math.sqrt(8 / 35040), 12)
  })
  it('builds finite formulaPath values for intraday bars using barsPerYear', async () => {
    const pathMod = await requireRepoModule('src/domain/formula-research/path/formulaPath.js', 'F4')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 100, pattern: 'mean-reverting' })
    const path = pathMod.buildFormulaPath(rows, { tradingDaysPerYear: 35040, deltaSlope: 0.5 })
    const valid = path.filter((p) => Number.isFinite(p.deltaLower) && Number.isFinite(p.deltaUpper))
    expect(valid.length).toBeGreaterThan(0)
    expect(valid.at(-1).deltaUpper).toBeGreaterThan(valid.at(-1).deltaLower)
  })
})

describe('Tier 1 — F5: invertDeltaBand Bijection & getDeltaBandCurvature Bleed', () => {
  it('round-trips getDeltaBands -> invertDeltaBand within 1e-9 precision', async () => {
    const opts = await requireRepoModule(OPTS, 'F5')
    const base = { entryPrice: 3000, formulaHorizonSessions: 16, z: 1, tradingDaysPerYear: 35040 }
    const band = opts.getDeltaBands({ ...base, iv: 0.72, deltaSlope: 0.42 })
    const inv = opts.invertDeltaBand({ ...base, lowerPrice: band.long.low, upperPrice: band.long.high })
    expect(inv.observedRatio).toBeCloseTo(band.longRatio, 9)
    expect(inv.impliedVol).toBeCloseTo(0.72, 9)
    expect(inv.impliedDeltaSlope).toBeCloseTo(0.42, 9)
  })
  it('computes strictly negative V"(P) inside (K/r, K*r) matching closed form', async () => {
    const curv = (await requireRepoModule(DBO, 'F5')).getDeltaBandCurvature({ price: 2950, cost: 3000, ratio: 1.08 })
    expect(curv).toBeLessThan(0)
    expect(curv).toBeCloseTo(-Math.sqrt(3000 * 1.08) / (2 * 0.08 * Math.pow(2950, 1.5)), 12)
  })
  it('returns exact 0 curvature outside [K/r, K*r]', async () => {
    const m = await requireRepoModule(DBO, 'F5')
    expect(m.getDeltaBandCurvature({ price: 2400, cost: 3000, ratio: 1.08 })).toBe(0)
    expect(m.getDeltaBandCurvature({ price: 3600, cost: 3000, ratio: 1.08 })).toBe(0)
  })
  it('computes per-bar negative convexity bleed 0.5 * |V"(P)| * P^2 * barVol^2', async () => {
    const m = await requireRepoModule(DBO, 'F5')
    const bleedFn = requireExport(m, 'getDeltaBandCurvatureBleed', 'F5')
    const curv = m.getDeltaBandCurvature({ price: 3000, cost: 3000, ratio: 1.06 })
    const res = bleedFn({ price: 3000, cost: 3000, ratio: 1.06, barVol: 0.008 })
    expect(res.status).toBe('ok')
    expect(assertFinite(res.bleedPerBar, 'bleedPerBar')).toBeCloseTo(0.5 * Math.abs(curv) * 9e6 * 6.4e-5, 10)
  })
  it('computes implied-minus-realized vol spread in invertDeltaBand', async () => {
    const m = await requireRepoModule(DBO, 'F5')
    const inv = m.invertDeltaBand({
      lowerPrice: 2850,
      upperPrice: 3150,
      entryPrice: 3000,
      formulaHorizonSessions: 24,
      tradingDaysPerYear: 35040,
      realizedVol: 0.45,
    })
    assertFinite(inv.impliedMinusRealizedVol, 'impliedMinusRealizedVol')
    expect(inv.impliedToRealizedRatio).toBeCloseTo(inv.impliedVol / 0.45, 9)
  })
})

describe('Tier 1 — F6: Monotonic AR(1) & Finite Quantile Horizon', () => {
  it('identifies monotonic-decay AR(1) when 0 < rho < 1 and computes exact half-life', async () => {
    const core = await requireRepoModule(CORE, 'F6')
    const res = core.meanReversionHalfLife({
      costDistanceSeries: Array.from({ length: 24 }, (_, i) => -0.05 * Math.pow(0.75, i)),
    })
    expect(res.decayMode).toBe('monotonic-decay')
    expect(res.arCoefficient).toBeCloseTo(0.75, 6)
    expect(res.halfLifeSessions).toBeCloseTo(Math.log(2) / -Math.log(0.75), 6)
  })
  it('derives Theorem 1 finite recovery horizon H_bars = ceil(HL * log2(1 / (1 - q)))', async () => {
    const sh = await requireRepoModule(SH, 'F6')
    const res = sh.deriveRecoveryHorizon({
      cycleStartPrice: 90,
      anchorPrice: 100,
      targetPrice: 96.8,
      halfLifeSessions: 4.5,
      side: 'long',
    })
    expect(res.eligible).toBe(true)
    expect(res.modelHorizonSessions).toBe(Math.ceil(4.5 * Math.log2(1 / 0.32)))
  })
  it('increases H_bars monotonically across finite q values (0.50 -> 0.68 -> 0.85)', async () => {
    const sh = await requireRepoModule(SH, 'F6')
    const h = [0.5, 0.68, 0.85].map(
      (q) =>
        sh.deriveRecoveryHorizon({
          cycleStartPrice: 100,
          anchorPrice: 120,
          targetPrice: 100 + 20 * q,
          halfLifeSessions: 6,
          side: 'long',
        }).modelHorizonSessions,
    )
    expect(h[0] < h[1] && h[1] < h[2]).toBe(true)
  })
  it('derives executable short-hold window for intraday Z-score excursion', async () => {
    const sh = await requireRepoModule(SH, 'F6')
    const win = sh.deriveShortHoldWindow({
      zScore: -2.1,
      halfLifeSessions: 5,
      costDistance: -0.03,
      recoveryFraction: 0.68,
      minimumGrossReturn: 0.012,
      side: 'long',
    })
    expect(win.eligible).toBe(true)
    expect(win.executableHoldingSessions).toBe(Math.ceil(5 * Math.log2(1 / 0.32)))
  })
  it('standardizes deviationScore Z using period volatility over H_bars', async () => {
    const core = await requireRepoModule(CORE, 'F6')
    const res = core.deviationScore({
      costDistance: -0.025,
      annualVol: 0.8,
      formulaHorizonSessions: 12,
      tradingDaysPerYear: 35040,
    })
    expect(res.z).toBeCloseTo(-0.025 / (0.8 * Math.sqrt(12 / 35040)), 9)
  })
})

describe('Tier 1 — F7: Causal UTC Diurnal Slot Normalization & Sessions', () => {
  const runMicro = async (rows, interval = '1h') =>
    (await requireApi(MICRO, 'analyzeIntradayMicrostructure', 'F7'))(rows, { interval, tradingDaysPerYear: 365 })
  it('assigns deterministic UTC slot indices 0..B_day-1 across a full 24h intraday day', async () => {
    const res = await runMicro(generateIntradayOhlcv({ intervalMinutes: 60, count: 24 }).rows)
    expect(res.status).toBe('ready')
    expect(res.futureRowsUsed).toBe(false)
    expect(res.path.map((p) => p.utcSlot)).toEqual(Array.from({ length: 24 }, (_, i) => i))
  })
  it('classifies Asia, Europe, US, off-peak, and EU-US Overlap UTC sessions accurately', async () => {
    const out = (await runMicro(generateIntradayOhlcv({ intervalMinutes: 60, count: 24 }).rows)).path
    expect([out[2].sessionId, out[9].sessionId, out[19].sessionId, out[22].sessionId]).toEqual([
      'asia',
      'europe',
      'us',
      'off-peak',
    ])
    expect(out[14].isEuUsOverlap).toBe(true)
  })
  it('normalizes slotVolumeRatio V_tilde strictly against prior same-slot bars', async () => {
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 72 })
    rows[24].volume = rows[0].volume
    rows[48].volume = rows[0].volume * 2
    expect((await runMicro(rows)).path[48].slotVolumeRatio).toBeCloseTo(2, 6)
  })
  it('produces positive finite deseasonalizedAtr across intraday series', async () => {
    const res = await runMicro(generateIntradayOhlcv({ intervalMinutes: 15, count: 120 }).rows, '15m')
    expect(assertFinite(res.latest.deseasonalizedAtr, 'deseasonalizedAtr')).toBeGreaterThan(0)
  })
  it('maintains slotVolumeRatio near 1.0 when same-slot volume is stationary', async () => {
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 72 })
    for (let i = 0; i < rows.length; i += 24) rows[i].volume = 500
    expect((await runMicro(rows)).path[48].slotVolumeRatio).toBeCloseTo(1, 6)
  })
})

describe('Tier 1 — F8: Fractal Macro Anchor & Dual-Reset Session VWAP', () => {
  it('computes O(N) macroAnchor over 3*w_cost and flags uptrend vs waterfall regimes', async () => {
    const analyze = await requireApi(MICRO, 'analyzeIntradayMicrostructure', 'F8')
    const opts = { interval: '15m', tradingDaysPerYear: 365 }
    const up = analyze(generateIntradayOhlcv({ intervalMinutes: 15, count: 80, pattern: 'uptrend' }).rows, opts).latest
    const down = analyze(
      generateIntradayOhlcv({ intervalMinutes: 15, count: 80, pattern: 'waterfall' }).rows,
      opts,
    ).latest
    assertFinite(up.macroAnchor, 'macroAnchor')
    expect(up.macroTrend).toMatch(/bull|up/i)
    expect(down.isWaterfall).toBe(true)
    expect(down.macroTrend).toMatch(/bear|waterfall|down/i)
  })
  it('resets utc24hVwap and std bands cleanly at UTC 00:00', async () => {
    const analyze = await requireApi(MICRO, 'analyzeIntradayMicrostructure', 'F8')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 30, startIso: '2026-03-01T20:00:00.000Z' })
    const out = analyze(rows, { interval: '1h', tradingDaysPerYear: 365 }).path
    expect(out[4].utc24hVwap).toBeCloseTo((rows[4].high + rows[4].low + rows[4].close) / 3, 6)
    expect(out[7].utc24hUpper).toBeGreaterThanOrEqual(out[7].utc24hVwap)
    expect(out[7].utc24hLower).toBeLessThanOrEqual(out[7].utc24hVwap)
    assertFinite(out[7].costLow, 'costLow')
  })
  it('resets funding8hVwap at 00:00, 08:00, and 16:00 UTC boundaries', async () => {
    const analyze = await requireApi(MICRO, 'analyzeIntradayMicrostructure', 'F8')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 24 })
    const out = analyze(rows, { interval: '1h', tradingDaysPerYear: 365 }).path
    for (const h of [0, 8, 16])
      expect(out[h].funding8hVwap).toBeCloseTo((rows[h].high + rows[h].low + rows[h].close) / 3, 6)
  })
  it('computes perp basisFraction and cumulativeFundingProxy via core.js', async () => {
    const core = await requireRepoModule(CORE, 'F8')
    const res = core.estimateCumulativeFundingProxy({ perpTwap: 60120, spotTwap: 60000, horizonHours: 8 })
    expect(res.basisFraction).toBeCloseTo(0.002, 8)
    expect(res.cumulativeFundingProxy).toBeCloseTo(0.002 / 3, 8)
  })
  it('evaluates positive perp short funding netCarry via core.js', async () => {
    const core = await requireRepoModule(CORE, 'F8')
    const carry = core.netCarry(buildNetCarryInput())
    expect(carry.scenarioViable).toBe(true)
    expect(carry.netReturn).toBeCloseTo(0.017, 8)
  })
})
