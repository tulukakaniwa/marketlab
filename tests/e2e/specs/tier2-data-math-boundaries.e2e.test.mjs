import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertCausalPrefixEqual,
  createIsolatedPinia,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  buildNetCarryInput,
  createBinanceFetchMock,
  createMockFeedData,
  generateIntradayOhlcv,
  importRowsToStore,
} from '../helpers/e2eFixtures.mjs'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Tier 2 — F1 Boundaries: Binance Public Client Error Handling', () => {
  it('propagates HTTP 429 rate-limit error cleanly from Spot klines fetch', async () => {
    const m = await requireRepoModule('src/infrastructure/market-data/binancePublicClient.js', 'F1-B1')
    const fetchSpot = requireExport(m, 'fetchBinanceSpotKlines', 'F1-B1')
    const mock = vi.fn().mockResolvedValue({ ok: false, status: 429, statusText: 'Too Many Requests' })
    await expect(fetchSpot({ symbol: 'BTCUSDT', interval: '15m', fetchImpl: mock })).rejects.toThrow(/429|HTTP/i)
  })

  it('propagates network timeout / AbortError cleanly', async () => {
    const m = await requireRepoModule('src/infrastructure/market-data/binancePublicClient.js', 'F1-B2')
    const fetchSpot = requireExport(m, 'fetchBinanceSpotKlines', 'F1-B2')
    const mock = vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError'))
    await expect(fetchSpot({ symbol: 'BTCUSDT', interval: '15m', fetchImpl: mock })).rejects.toThrow()
  })

  it('rejects malformed non-array Spot klines JSON payload', async () => {
    const m = await requireRepoModule('src/infrastructure/market-data/binancePublicClient.js', 'F1-B3')
    const fetchSpot = requireExport(m, 'fetchBinanceSpotKlines', 'F1-B3')
    const mock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ code: -1121 }) })
    await expect(fetchSpot({ symbol: 'BTCUSDT', interval: '15m', fetchImpl: mock })).rejects.toThrow()
  })

  it('rejects empty symbol or unsupported interval without issuing network calls', async () => {
    const m = await requireRepoModule('src/infrastructure/market-data/binancePublicClient.js', 'F1-B4')
    const fetchSpot = requireExport(m, 'fetchBinanceSpotKlines', 'F1-B4')
    const mock = vi.fn()
    await expect(fetchSpot({ symbol: '', interval: '15m', fetchImpl: mock })).rejects.toThrow()
    await expect(fetchSpot({ symbol: 'BTCUSDT', interval: '7m', fetchImpl: mock })).rejects.toThrow()
    expect(mock).not.toHaveBeenCalled()
  })

  it('degrades gracefully when Perp endpoints fail without crashing', async () => {
    const m = await requireRepoModule('src/infrastructure/market-data/binancePublicClient.js', 'F1-B5')
    const fetchPerp = requireExport(m, 'fetchBinancePerpMarket', 'F1-B5')
    const mock = vi.fn().mockResolvedValue({ ok: false, status: 503, statusText: 'Unavailable' })
    const res = await fetchPerp({ symbol: 'BTCUSDT', interval: '15m', fetchImpl: mock })
    expect(res.available).toBe(false)
    expect(res.errors.length).toBeGreaterThan(0)
  })
})

describe('Tier 2 — F2 Boundaries: Custom Pair Validation & Double-Failure Isolation', () => {
  it('rejects invalid non-USDT or malformed custom pair input without wiping prior store rows', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule('src/stores/labStore.js', 'F2-B1')).useLabStore()
    await importRowsToStore(store, generateIntradayOhlcv({ intervalMinutes: 15, count: 30 }).rows)
    const res = await requireExport(store, 'loadCustomCryptoPair', 'F2-B1')('INVALID!!!', '15m')
    expect(res).toBeNull()
    expect(store.cryptoFeedState?.status).toBe('error')
    expect(store.rows.length).toBe(30)
  })

  it('surfaces error cleanly when both Binance API and static fallback fail', async () => {
    const feedMod = await requireRepoModule('src/composables/useCryptoMarketFeed.js', 'F2-B2')
    const data = createMockFeedData()
    const mock = vi.fn().mockRejectedValue(new Error('All offline'))
    const feed = requireExport(feedMod, 'useCryptoMarketFeed', 'F2-B2')({ data, fetchImpl: mock })
    const res = await feed.loadCryptoMarket({ symbol: 'ZZZNOEXISTUSDT', interval: '15m' })
    expect(res.status).toBe('error')
    expect(data.error.value).toBeTruthy()
  })

  it('degrades gracefully to Spot-only provenance when Perp endpoint fails but Spot succeeds', async () => {
    const feedMod = await requireRepoModule('src/composables/useCryptoMarketFeed.js', 'F2-B3')
    const data = createMockFeedData()
    const mock = vi.fn(createBinanceFetchMock({ intervalMinutes: 15, count: 24, failPerp: true }).fetchFn)
    const feed = requireExport(feedMod, 'useCryptoMarketFeed', 'F2-B3')({ data, fetchImpl: mock })
    const state = await feed.loadCryptoMarket({ symbol: 'BTCUSDT', interval: '15m' })
    expect(data.rows.value.length).toBe(24)
    expect(state.mode).toBe('live')
    expect(state.fundingRate).toBeNull()
  })

  it('verifies fallback intraday OHLCV rows satisfy assessOhlcvQuality non-synthetic invariants', async () => {
    const ohlcv = await requireRepoModule('src/domain/market-data/ohlcv.js', 'F2-B4')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 40 })
    const q = ohlcv.assessOhlcvQuality(rows, { minimumRangedRows: 20 })
    expect(q.duplicateRows).toBe(0)
    expect(q.suspectedSyntheticOpen).toBe(false)
  })

  it('clears prior fallbackReason once live connectivity recovers', async () => {
    const feedMod = await requireRepoModule('src/composables/useCryptoMarketFeed.js', 'F2-B5')
    const data = createMockFeedData()
    let failLive = true
    const off = createBinanceFetchMock({ intervalMinutes: 15, count: 24, failLive: true }).fetchFn
    const on = createBinanceFetchMock({ intervalMinutes: 15, count: 24, failLive: false }).fetchFn
    const fetchImpl = (u, o) => (failLive ? off(u, o) : on(u, o))
    const feed = requireExport(feedMod, 'useCryptoMarketFeed', 'F2-B5')({ data, fetchImpl })
    expect((await feed.loadCryptoMarket({ symbol: 'BTCUSDT', interval: '15m' })).mode).toBe('fallback')
    failLive = false
    const r2 = await feed.loadCryptoMarket({ symbol: 'BTCUSDT', interval: '15m' })
    expect(r2.mode).toBe('live')
    expect(r2.fallbackReason).toBeFalsy()
  })
})

describe('Tier 2 — F3 Boundaries: Timestamp Precision, TZ Rejection & Daily Non-Regression', () => {
  it('normalizes microsecond Binance kline timestamps to milliseconds cleanly', async () => {
    const ohlcv = await requireRepoModule('src/domain/market-data/ohlcv.js', 'F3-B1')
    const u0 = Date.parse('2026-03-01T00:00:00.000Z') * 1000
    const u1 = Date.parse('2026-03-01T00:15:00.000Z') * 1000
    const parsed = ohlcv.parseBinanceKlines(`${u0},60000,60100,59900,60050,10\n${u1},60050,60200,60000,60150,12`)
    expect(parsed[0].date).toBe('2026-03-01T00:00:00.000Z')
    expect(parsed[1].date).toBe('2026-03-01T00:15:00.000Z')
  })

  it('rejects ambiguous timezone-less intraday strings in toVelaTime', async () => {
    const adapter = await requireRepoModule('src/infrastructure/charting/velaResearchAdapter.js', 'F3-B2')
    expect(Number.isNaN(adapter.toVelaTime('2026-03-01T00:15:00'))).toBe(true)
    expect(Number.isFinite(adapter.toVelaTime('2026-03-01T00:15:00.000Z'))).toBe(true)
  })

  it('rejects unclosed intraday bars in completedBarTime', async () => {
    const timeMod = await requireRepoModule('src/domain/market-impact/impactChartTime.js', 'F3-B3')
    const row = { date: '2026-03-01T00:00:00.000Z', close: 2000, isClosed: false }
    expect(timeMod.completedBarTime(row, { timeframe: '15m' }).reason).toBe('unclosed-session')
  })

  it('throws explicit error on unsupported timeframe in toVelaTimeframe', async () => {
    const adapter = await requireRepoModule('src/infrastructure/charting/velaResearchAdapter.js', 'F3-B4')
    expect(() => adapter.toVelaTimeframe('99x')).toThrow()
  })

  it('preserves CN/HK/US daily YYYY-MM-DD and tradingDaysPerYear defaults without regression', async () => {
    const tdpy = await requireRepoModule('src/domain/market-data/tdpy.js', 'F3-B5')
    const ohlcv = await requireRepoModule('src/domain/market-data/ohlcv.js', 'F3-B5')
    expect(tdpy.inferTdpy({ symbol: '600519', market: 'A股' }).value).toBe(242)
    expect(tdpy.inferTdpy({ symbol: '0700.HK', market: '港股' }).value).toBe(242)
    expect(tdpy.inferTdpy({ symbol: 'AAPL', market: '美股' }).value).toBe(252)
    const { csvText } = generateIntradayOhlcv({ intervalMinutes: 1440, count: 10 })
    expect(ohlcv.parseCsvText(csvText)[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('Tier 2 — F4 Boundaries: barsPerYear Domain Guards & Causal Path Invariance', () => {
  it('handles missing or unknown sample gracefully in resolveBarsPerYear', async () => {
    const tdpy = await requireRepoModule('src/domain/market-data/tdpy.js', 'F4-B1')
    const res = requireExport(tdpy, 'resolveBarsPerYear', 'F4-B1')({ sample: null, interval: '15m' })
    expect(res.barsPerYear).toBeNull()
    expect(res.basis).toBe('missing-input')
  })

  it('returns null from getDeltaBands when wave >= 1', async () => {
    const opts = await requireRepoModule('src/domain/formulas/options.js', 'F4-B2')
    expect(
      opts.getDeltaBands({
        entryPrice: 60000,
        formulaHorizonSessions: 100000,
        iv: 2.5,
        deltaSlope: 0.5,
        tradingDaysPerYear: 35040,
      }),
    ).toBeNull()
  })

  it('returns null from getDeltaBands on non-positive entryPrice, horizon, iv, or barsPerYear', async () => {
    const opts = await requireRepoModule('src/domain/formulas/options.js', 'F4-B3')
    expect(
      opts.getDeltaBands({
        entryPrice: 0,
        formulaHorizonSessions: 12,
        iv: 0.6,
        deltaSlope: 0.5,
        tradingDaysPerYear: 35040,
      }),
    ).toBeNull()
    expect(
      opts.getDeltaBands({
        entryPrice: 60000,
        formulaHorizonSessions: 12,
        iv: 0.6,
        deltaSlope: 0.5,
        tradingDaysPerYear: -1,
      }),
    ).toBeNull()
  })

  it('preserves strict causal prefix invariance in buildMarketStatePath across intraday bars', async () => {
    const cost = await requireRepoModule('src/domain/market-data/cost.js', 'F4-B4')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 100 })
    const prefix = cost.buildMarketStatePath(rows.slice(0, 60), 35040)
    const mutated = rows.map((r, i) => (i >= 60 ? { ...r, close: r.close * 1.4, high: r.high * 1.45 } : r))
    assertCausalPrefixEqual(prefix, cost.buildMarketStatePath(mutated, 35040), 60, 'buildMarketStatePath')
  })

  it('preserves strict causal prefix invariance in buildFormulaPath across intraday bars', async () => {
    const pathMod = await requireRepoModule('src/domain/formula-research/path/formulaPath.js', 'F4-B5')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 100 })
    const prefix = pathMod.buildFormulaPath(rows.slice(0, 60), { tradingDaysPerYear: 35040 })
    const mutated = rows.map((r, i) => (i >= 60 ? { ...r, close: r.close * 0.6, low: r.low * 0.55 } : r))
    assertCausalPrefixEqual(
      prefix,
      pathMod.buildFormulaPath(mutated, { tradingDaysPerYear: 35040 }),
      60,
      'buildFormulaPath',
    )
  })
})

describe('Tier 2 — F5 Boundaries: Inverse Bijection & Curvature Degeneracies', () => {
  it('returns null from invertDeltaBand when entryPrice is outside [lowerPrice, upperPrice]', async () => {
    const m = await requireRepoModule('src/domain/formulas/deltaBandOperators.js', 'F5-B1')
    expect(
      m.invertDeltaBand({
        lowerPrice: 2900,
        upperPrice: 3100,
        entryPrice: 2800,
        formulaHorizonSessions: 12,
        tradingDaysPerYear: 35040,
      }),
    ).toBeNull()
  })

  it('returns null from invertDeltaBand when upperPrice <= lowerPrice or lowerPrice <= 0', async () => {
    const m = await requireRepoModule('src/domain/formulas/deltaBandOperators.js', 'F5-B2')
    expect(
      m.invertDeltaBand({
        lowerPrice: 3100,
        upperPrice: 2900,
        entryPrice: 3000,
        formulaHorizonSessions: 12,
        tradingDaysPerYear: 35040,
      }),
    ).toBeNull()
  })

  it('returns null from invertDeltaBand when z exceeds observedRatio', async () => {
    const m = await requireRepoModule('src/domain/formulas/deltaBandOperators.js', 'F5-B3')
    expect(
      m.invertDeltaBand({
        lowerPrice: 2950,
        upperPrice: 3050,
        entryPrice: 3000,
        formulaHorizonSessions: 12,
        z: 1.5,
        tradingDaysPerYear: 35040,
      }),
    ).toBeNull()
  })

  it('returns null from getDeltaBandCurvature for ratio <= 1 or non-positive price/cost', async () => {
    const m = await requireRepoModule('src/domain/formulas/deltaBandOperators.js', 'F5-B4')
    expect(m.getDeltaBandCurvature({ price: 3000, cost: 3000, ratio: 1 })).toBeNull()
    expect(m.getDeltaBandCurvature({ price: 0, cost: 3000, ratio: 1.05 })).toBeNull()
  })

  it('scales curvature bleed quadratically with barVol, yields 0 outside band, and returns null on invalid inputs', async () => {
    const m = await requireRepoModule('src/domain/formulas/deltaBandOperators.js', 'F5-B5')
    const bleedFn = requireExport(m, 'getDeltaBandCurvatureBleed', 'F5-B5')
    const b1 = bleedFn({ price: 3000, cost: 3000, ratio: 1.06, barVol: 0.005 })
    const b2 = bleedFn({ price: 3000, cost: 3000, ratio: 1.06, barVol: 0.01 })
    const bOut = bleedFn({ price: 3500, cost: 3000, ratio: 1.06, barVol: 0.01 })
    expect(b1.status).toBe('ok')
    expect(b2.bleedPerBar / b1.bleedPerBar).toBeCloseTo(4, 9)
    expect(bOut.inRange).toBe(false)
    expect(bOut.bleedPerBar).toBe(0)
    expect(bleedFn({ price: 0, cost: 3000, ratio: 1.06, barVol: 0.01 })).toBeNull()
    expect(bleedFn({ price: 3000, cost: 3000, ratio: 1, barVol: 0.01 })).toBeNull()
    expect(bleedFn({ price: 3000, cost: 3000, ratio: 1.06, barVol: -0.01 })).toBeNull()
    expect(bleedFn({ price: 3000, cost: 3000, ratio: 1.06, barVol: Number.NaN })).toBeNull()
  })
})

describe('Tier 2 — F6 Boundaries: Theorem 1 Finite Quantile & AR(1) Gates', () => {
  it('strictly rejects asymptotic q = 1 (targetPrice === anchorPrice) in deriveRecoveryHorizon', async () => {
    const sh = await requireRepoModule('src/domain/formulas/shortHold.js', 'F6-B1')
    const res = sh.deriveRecoveryHorizon({
      cycleStartPrice: 90,
      anchorPrice: 100,
      targetPrice: 100,
      halfLifeSessions: 5,
      side: 'long',
    })
    expect(res.eligible).toBe(false)
    expect(res.status).not.toBe('eligible')
  })

  it('strictly rejects 0% washout (q <= 0) in deriveRecoveryHorizon', async () => {
    const sh = await requireRepoModule('src/domain/formulas/shortHold.js', 'F6-B2')
    expect(
      sh.deriveRecoveryHorizon({
        cycleStartPrice: 90,
        anchorPrice: 100,
        targetPrice: 90,
        halfLifeSessions: 5,
        side: 'long',
      }).eligible,
    ).toBe(false)
  })

  it('returns null from deriveShortHoldWindow for recoveryFraction <= 0 or >= 1', async () => {
    const sh = await requireRepoModule('src/domain/formulas/shortHold.js', 'F6-B3')
    expect(
      sh.deriveShortHoldWindow({ zScore: -2, halfLifeSessions: 5, recoveryFraction: 0, minimumGrossReturn: 0.01 }),
    ).toBeNull()
    expect(
      sh.deriveShortHoldWindow({ zScore: -2, halfLifeSessions: 5, recoveryFraction: 1, minimumGrossReturn: 0.01 }),
    ).toBeNull()
  })

  it('rejects non-stationary rho >= 1 and oscillating rho < 0 as non-monotonic-decay', async () => {
    const core = await requireRepoModule('src/domain/formulas/core.js', 'F6-B4')
    expect(core.meanReversionHalfLife({ costDistanceSeries: [0.01, 0.02, 0.04, 0.08, 0.16, 0.32] }).decayMode).toBe(
      'non-stationary',
    )
    expect(
      core.meanReversionHalfLife({ costDistanceSeries: [0.04, -0.03, 0.02, -0.015, 0.01, -0.007] }).decayMode,
    ).toBe('oscillating-decay')
  })

  it('returns null from meanReversionHalfLife when series has fewer than 5 finite points', async () => {
    const core = await requireRepoModule('src/domain/formulas/core.js', 'F6-B5')
    expect(core.meanReversionHalfLife({ costDistanceSeries: [-0.02, -0.01, -0.005, -0.002] })).toBeNull()
  })
})

describe('Tier 2 — F7 Boundaries: Diurnal Prefix Causality & Zero-Volume Safety', () => {
  it('enforces strict causal prefix invariance on slotVolumeRatio and deseasonalizedAtr', async () => {
    const m = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js', 'F7-B1')
    const analyze = requireExport(m, 'analyzeIntradayMicrostructure', 'F7-B1')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 96 })
    const prefix = analyze(rows.slice(0, 60), { interval: '1h', tradingDaysPerYear: 365 })
    const mutated = rows.map((r, i) => (i >= 60 ? { ...r, volume: r.volume * 20, high: r.high * 1.3 } : r))
    const full = analyze(mutated, { interval: '1h', tradingDaysPerYear: 365 })
    expect(prefix.futureRowsUsed).toBe(false)
    expect(full.futureRowsUsed).toBe(false)
    assertCausalPrefixEqual(prefix.path, full.path, 60, 'diurnal-normalization')
  })

  it('handles first-ever UTC slot bar without prior same-slot history cleanly (finite non-NaN)', async () => {
    const m = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js', 'F7-B2')
    const analyze = requireExport(m, 'analyzeIntradayMicrostructure', 'F7-B2')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 6 })
    expect(Number.isFinite(analyze(rows, { interval: '1h', tradingDaysPerYear: 365 }).path[0].slotVolumeRatio)).toBe(
      true,
    )
    const sqRows = generateIntradayOhlcv({ intervalMinutes: 15, count: 160, pattern: 'squeeze-breakout' }).rows
    const warmup = analyze(sqRows, { interval: '15m', tradingDaysPerYear: 365 }).path.filter(
      (pt) => pt.slotSampleCount === 1 && pt.annualVol > 0,
    )
    expect(warmup.length).toBeGreaterThan(0)
    for (const pt of warmup) {
      expect(Number.isFinite(pt.deseasonalizedVolatility)).toBe(true)
      expect(pt.deseasonalizedVolatility).toBeLessThanOrEqual(Math.max(0.5, pt.annualVol * 8))
    }
  })
  it('guards against zero prior same-slot volume without Infinity or NaN', async () => {
    const m = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js', 'F7-B3')
    const analyze = requireExport(m, 'analyzeIntradayMicrostructure', 'F7-B3')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 48 })
    rows[0].volume = 0
    rows[24].volume = 100
    expect(Number.isFinite(analyze(rows, { interval: '1h', tradingDaysPerYear: 365 }).path[24].slotVolumeRatio)).toBe(
      true,
    )
  })
  it('handles UTC session boundary instants deterministically across 24h cycle', async () => {
    const m = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js', 'F7-B4')
    const analyze = requireExport(m, 'analyzeIntradayMicrostructure', 'F7-B4')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 30, count: 48 })
    const valid = new Set(['asia', 'europe', 'us', 'off-peak'])
    expect(analyze(rows, { interval: '30m', tradingDaysPerYear: 365 }).path.every((p) => valid.has(p.sessionId))).toBe(
      true,
    )
  })
  it('returns empty status and empty path safely on empty input', async () => {
    const m = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js', 'F7-B5')
    const analyze = requireExport(m, 'analyzeIntradayMicrostructure', 'F7-B5')
    const res = analyze([], { interval: '15m', tradingDaysPerYear: 365 })
    expect(res.status).toBe('empty')
    expect(res.futureRowsUsed).toBe(false)
    expect(res.path).toEqual([])
    expect(res.latest).toBeNull()
  })
})

describe('Tier 2 — F8 Boundaries: Macro/VWAP Causal Prefix & Session Rollover Isolation', () => {
  it('enforces strict causal prefix invariance on macroAnchor, utc24hVwap, and funding8hVwap', async () => {
    const m = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js', 'F8-B1')
    const analyze = requireExport(m, 'analyzeIntradayMicrostructure', 'F8-B1')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 100 })
    const prefix = analyze(rows.slice(0, 50), { interval: '15m', tradingDaysPerYear: 365 })
    const mutated = rows.map((r, i) => (i >= 50 ? { ...r, close: r.close * 1.5, volume: r.volume * 50 } : r))
    assertCausalPrefixEqual(
      prefix.path,
      analyze(mutated, { interval: '15m', tradingDaysPerYear: 365 }).path,
      50,
      'macro-and-vwap',
    )
  })
  it('isolates UTC 00:00 rollover so prior-day volume spike never bleeds into new utc24hVwap', async () => {
    const m = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js', 'F8-B2')
    const analyze = requireExport(m, 'analyzeIntradayMicrostructure', 'F8-B2')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 30, startIso: '2026-03-01T20:00:00.000Z' })
    rows[3].volume = 9_999_999
    rows[3].close = 10_000
    expect(analyze(rows, { interval: '1h', tradingDaysPerYear: 365 }).path[4].utc24hVwap).toBeCloseTo(
      (rows[4].high + rows[4].low + rows[4].close) / 3,
      6,
    )
  })
  it('isolates 08:00/16:00 UTC rollover so prior 8h window never bleeds into funding8hVwap', async () => {
    const m = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js', 'F8-B3')
    const analyze = requireExport(m, 'analyzeIntradayMicrostructure', 'F8-B3')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 20 })
    rows[7].volume = 8_888_888
    rows[7].close = 12_000
    expect(analyze(rows, { interval: '1h', tradingDaysPerYear: 365 }).path[8].funding8hVwap).toBeCloseTo(
      (rows[8].high + rows[8].low + rows[8].close) / 3,
      6,
    )
  })
  it('rejects notional basis or horizon mismatch in netCarry', async () => {
    const core = await requireRepoModule('src/domain/formulas/core.js', 'F8-B4')
    expect(core.netCarry(buildNetCarryInput({ fundingNotionalBasis: '2x-perp' }))).toBeNull()
  })
  it('rejects non-positive grossRecoveryReturn in netCarry', async () => {
    const core = await requireRepoModule('src/domain/formulas/core.js', 'F8-B5')
    expect(core.netCarry(buildNetCarryInput({ targetPrice: 59_500 }))).toBeNull()
  })
})
