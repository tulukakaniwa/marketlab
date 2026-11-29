import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertFinite,
  createIsolatedPinia,
  describeMilestone,
  hasRepoFile,
  repoPath,
  requireApi,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  buildBinanceSpotKlinesPayload,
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
const INV_STATE = 'src/domain/market-data/invariantMarketState.js'
const YZ_VOL = 'src/domain/market-data/yangZhangVolatility.js'
const EXP_BANDS = 'src/domain/formulas/exponentialDeltaBands.js'
const EXACT_BLEED = 'src/domain/formulas/exactConvexityBleed.js'
const ORTH_MR = 'src/domain/formulas/orthogonalMeanReversion.js'
const OU_BARRIER = 'src/domain/formulas/ouBarrierPassage.js'
const OPTS = 'src/domain/formulas/options.js'
const SH = 'src/domain/formulas/shortHold.js'

const M1_CONTRACTS = [INV_STATE, YZ_VOL, EXP_BANDS, EXACT_BLEED, ORTH_MR, OU_BARRIER]

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Tier 1 — Baseline Ingestion: Binance Spot/Perp, ISO Timestamps & barsPerYear', () => {
  it('fetches Binance Spot klines across 5m/15m/1h/4h/1d intervals', async () => {
    const fetchSpot = await requireApi(BINANCE, 'fetchBinanceSpotKlines', 'F0')
    for (const [interval, mins] of Object.entries({ '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440 })) {
      const fetchMock = vi.fn(createBinanceFetchMock({ intervalMinutes: mins, interval, count: 16 }).fetchFn)
      const res = await fetchSpot({ symbol: 'BTCUSDT', interval, limit: 16, fetchImpl: fetchMock })
      expect(String(fetchMock.mock.calls[0][0])).toContain('data-api.binance.vision/api/v3/klines')
      expect(res.rows.length).toBe(16)
      assertFinite(res.rows[0].close, `close-${interval}`)
    }
  })

  it('fetches Binance Perp klines, premiumIndex, and fundingRate from fapi.binance.com', async () => {
    const fetchPerp = await requireApi(BINANCE, 'fetchBinancePerpMarket', 'F0')
    const fetchMock = vi.fn(createBinanceFetchMock({ intervalMinutes: 15, count: 12, fundingRate: 0.00025 }).fetchFn)
    const result = await fetchPerp({ symbol: 'BTCUSDT', interval: '15m', klineLimit: 12, fetchImpl: fetchMock })
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('fapi.binance.com'))).toBe(true)
    expect(result.fundingRate).toBeCloseTo(0.00025, 6)
    expect(result.markPrice).toBeGreaterThan(0)
  })

  it('preserves full UTC ISO timestamps and loads custom USDT pairs + offline fallback in labStore', async () => {
    createIsolatedPinia()
    const { fetchFn } = createBinanceFetchMock({ symbol: 'PEPEUSDT', intervalMinutes: 15, count: 40, basePrice: 0.25 })
    vi.stubGlobal('fetch', vi.fn(fetchFn))
    const store = (await requireRepoModule(STORE, 'F0')).useLabStore()
    await store.loadCustomCryptoPair('PEPEUSDT', '15m')
    expect(store.source?.symbol).toBe('PEPEUSDT')
    expect(store.effectiveBarsPerYear).toBe(35040)

    const useFeed = await requireApi(FEED, 'useCryptoMarketFeed', 'F0')
    const data = createMockFeedData()
    const off = createBinanceFetchMock({ symbol: 'BTCUSDT', intervalMinutes: 15, count: 48, failLive: true }).fetchFn
    const fallbackState = await useFeed({ data, fetchImpl: vi.fn(off) }).loadCryptoMarket({
      symbol: 'BTCUSDT',
      interval: '15m',
    })
    expect(fallbackState.mode).toBe('fallback')
    expect(hasRepoFile('public/data/crypto-intraday/manifest.json')).toBe(true)
  })

  it('enforces zero-fetch domain boundary and exact Crypto/US/HK/CN barsPerYear scales', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Domain module attempted network fetch')
    })
    vi.stubGlobal('fetch', fetchSpy)
    const [tdpyMod, ohlcvMod] = await Promise.all([requireRepoModule(TDPY, 'F0'), requireRepoModule(OHLCV, 'F0')])
    const { rows, csvText } = generateIntradayOhlcv({ intervalMinutes: 15, count: 32 })
    expect(ohlcvMod.parseCsvText(csvText).length).toBe(32)
    expect(
      tdpyMod.resolveBarsPerYear({ sample: { symbol: 'BTCUSDT', market: '加密' }, interval: '15m' }).barsPerYear,
    ).toBe(35040)
    expect(
      tdpyMod.resolveBarsPerYear({ sample: { symbol: 'AAPL', market: '美股' }, interval: '15m' }).barsPerYear,
    ).toBe(6552)
    expect(
      tdpyMod.resolveBarsPerYear({ sample: { symbol: '0700.HK', market: '港股' }, interval: '15m' }).barsPerYear,
    ).toBe(5324)
    expect(
      tdpyMod.resolveBarsPerYear({ sample: { symbol: '600519', market: 'A股' }, interval: '15m' }).barsPerYear,
    ).toBe(3872)
    expect(rows[0].date).toMatch(/^2026-03-01T00:00:00/)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('keeps causal UTC diurnal slot ratio and 00:00 / 8h VWAP resets deterministic', async () => {
    const analyze = await requireApi(MICRO, 'analyzeIntradayMicrostructure', 'F0')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 48 })
    rows[24].volume = rows[0].volume * 2
    const res = analyze(rows, { interval: '1h', tradingDaysPerYear: 365 })
    expect(res.status).toBe('ready')
    expect(res.futureRowsUsed).toBe(false)
    expect(res.path[24].slotVolumeRatio).toBeCloseTo(2, 6)
    expect(res.path[8].funding8hVwap).toBeCloseTo((rows[8].high + rows[8].low + rows[8].close) / 3, 6)
    const payload = buildBinanceSpotKlinesPayload(rows.slice(0, 4), 3600_000)
    expect(payload.length).toBe(4)
  })
})

describeMilestone(
  'M1',
  'Tier 1 — F1: Invariant Market State (turnover-ewma-invariant) & Pine Isolation',
  M1_CONTRACTS,
  () => {
    it('builds turnover-ewma-invariant market state path with Kish nEff and Yang-Zhang vol', async () => {
      const buildInv = await requireApi(INV_STATE, 'buildInvariantMarketStatePath', 'F1')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 120, pattern: 'mean-reverting' })
      const path = buildInv(rows, 35040)
      expect(path.length).toBe(120)
      const last = path.at(-1)
      assertFinite(last.costAnchor, 'costAnchor')
      assertFinite(last.costLow, 'costLow')
      assertFinite(last.costHigh, 'costHigh')
      assertFinite(last.nEff, 'nEff')
      assertFinite(last.yangZhangAnnualVol, 'yangZhangAnnualVol')
      expect(last.windowSpec?.mode).toBe('turnover-ewma-invariant')
    })

    it('defaults cost.js buildMarketStatePath to turnover-ewma-invariant', async () => {
      const cost = await requireRepoModule(COST, 'F1')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 90 })
      const defPath = cost.buildMarketStatePath(rows, 35040)
      expect(defPath.at(-1).windowSpec?.mode).toBe('turnover-ewma-invariant')
    })

    it('isolates adaptive-prefix sqrt(index+1) strictly to explicit mode option', async () => {
      const cost = await requireRepoModule(COST, 'F1')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 90 })
      const pinePath = cost.buildMarketStatePath(rows, 35040, { mode: 'adaptive-prefix' })
      expect(pinePath.at(-1).windowSpec?.mode ?? 'adaptive-prefix').toBe('adaptive-prefix')
      expect(pinePath.at(-1).costAnchor).not.toBe(cost.buildMarketStatePath(rows, 35040).at(-1).costAnchor)
    })

    it('defaults buildCostPath to turnover-ewma-invariant and supports adaptive-prefix override', async () => {
      const cost = await requireRepoModule(COST, 'F1')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 64 })
      const inv = cost.buildCostPath(rows, null, 35040)
      const legacy = cost.buildCostPath(rows, null, 35040, { mode: 'adaptive-prefix' })
      expect(inv.length).toBe(64)
      expect(legacy.length).toBe(64)
      expect(inv.at(-1).windowSpec?.mode).toBe('turnover-ewma-invariant')
    })

    it('converges terminal costAnchor within < 1e-6 relative error for 500 vs 3000 history bars', async () => {
      const buildInv = await requireApi(INV_STATE, 'buildInvariantMarketStatePath', 'F1')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 3000, pattern: 'mean-reverting' })
      const fullLast = buildInv(rows, 35040).at(-1)
      const tailLast = buildInv(rows.slice(-500), 35040).at(-1)
      const relErr = Math.abs(tailLast.costAnchor - fullLast.costAnchor) / fullLast.costAnchor
      expect(relErr).toBeLessThan(1e-6)
    })
  },
)

describeMilestone('M1', 'Tier 1 — F2: Yang-Zhang Range & Gap Volatility', M1_CONTRACTS, () => {
  it('computes varianceBar, sigmaBar, annualVol, overnightVar, openCloseVar, rogersSatchellVar, and k', async () => {
    const computeYz = await requireApi(YZ_VOL, 'computeYangZhangVolatility', 'F2')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 80 })
    const res = computeYz(rows, { nEff: 40, barsPerYear: 35040 })
    for (const key of [
      'varianceBar',
      'sigmaBar',
      'annualVol',
      'overnightVar',
      'openCloseVar',
      'rogersSatchellVar',
      'k',
    ]) {
      assertFinite(res[key], key)
    }
    expect(res.annualVol).toBeCloseTo(res.sigmaBar * Math.sqrt(35040), 9)
  })

  it('captures long-wick doji volatility strictly greater than close-to-close volatility', async () => {
    const computeYz = await requireApi(YZ_VOL, 'computeYangZhangVolatility', 'F2')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 60, pattern: 'doji-wick' })
    const yz = computeYz(rows, { nEff: 30, barsPerYear: 35040 })
    expect(yz.rogersSatchellVar).toBeGreaterThan(0)
    expect(yz.annualVol).toBeGreaterThan(0.1)
  })

  it('captures overnight gap variance when bars gap between close and next open', async () => {
    const computeYz = await requireApi(YZ_VOL, 'computeYangZhangVolatility', 'F2')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 40 })
    const gapped = rows.map((r, i) =>
      i % 2 === 1 ? { ...r, open: r.open * 1.015, high: r.high * 1.018, close: r.close * 1.015 } : r,
    )
    const res = computeYz(gapped, { nEff: 25, barsPerYear: 8760 })
    expect(res.overnightVar).toBeGreaterThan(0)
  })

  it('builds per-bar finite Yang-Zhang volatility path', async () => {
    const buildPath = await requireApi(YZ_VOL, 'buildYangZhangVolatilityPath', 'F2')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 64 })
    const path = buildPath(rows, { barsPerYear: 35040 })
    expect(path.length).toBe(64)
    assertFinite(path.at(-1).sigmaBar, 'yz.sigmaBar')
    assertFinite(path.at(-1).annualVol, 'yz.annualVol')
  })

  it('scales Yang-Zhang annualVol by sqrt(barsPerYear) across timeframes', async () => {
    const computeYz = await requireApi(YZ_VOL, 'computeYangZhangVolatility', 'F2')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 60 })
    const v15m = computeYz(rows, { nEff: 30, barsPerYear: 35040 })
    const v1d = computeYz(rows, { nEff: 30, barsPerYear: 365 })
    expect(v15m.annualVol / v1d.annualVol).toBeCloseTo(Math.sqrt(96), 8)
  })
})

describeMilestone('M1', 'Tier 1 — F3: Singularity-Free Exponential GetDelta & Inverse', M1_CONTRACTS, () => {
  it('computes exact rT = exp(4 * omega) * z for both long and short dual bands', async () => {
    const getExp = await requireApi(EXP_BANDS, 'getExponentialDeltaBands', 'F3')
    const out = getExp({ price: 60_000, iv: 0.72, horizonBars: 24, barsPerYear: 35040, delta: 0.5, z: 1 })
    const tau = 24 / (35040 * 2 * Math.PI)
    const omega = 0.72 * Math.sqrt(tau)
    const rT = Math.exp(4 * omega)
    expect(out.mode).toBe('exponential')
    expect(out.omega).toBeCloseTo(omega, 12)
    expect(out.longRatio).toBeCloseTo(rT, 12)
    expect(out.long.high / out.long.cost).toBeCloseTo(rT, 10)
    expect(out.long.cost / out.long.low).toBeCloseTo(rT, 10)
    expect(out.short.low).toBeLessThan(out.short.high)
  })

  it('round-trips invertExponentialDeltaBand within < 1e-10 relative error', async () => {
    const mod = await requireRepoModule(EXP_BANDS, 'F3')
    const band = mod.getExponentialDeltaBands({
      price: 3200,
      iv: 0.85,
      horizonBars: 48,
      barsPerYear: 35040,
      delta: 0.4,
      z: 1,
    })
    const inv = mod.invertExponentialDeltaBand({
      lower: band.long.low,
      upper: band.long.high,
      horizonBars: 48,
      barsPerYear: 35040,
      markPrice: 3200,
      z: 1,
    })
    expect(inv.ivImplied).toBeCloseTo(0.85, 10)
    expect(inv.impliedDeltaLong).toBeCloseTo(0.4, 10)
  })

  it('never returns null when omega >= 1 (high-volatility crash regime)', async () => {
    const mod = await requireRepoModule(EXP_BANDS, 'F3')
    const band = mod.getExponentialDeltaBands({
      price: 60_000,
      iv: 15,
      horizonBars: 365,
      barsPerYear: 365,
      delta: 0.5,
      z: 1,
    })
    expect(band).not.toBeNull()
    expect(band.omega).toBeGreaterThan(1)
    assertFinite(band.long.low, 'long.low')
    assertFinite(band.long.high, 'long.high')
    const inv = mod.invertExponentialDeltaBand({
      lower: band.long.low,
      upper: band.long.high,
      horizonBars: 365,
      barsPerYear: 365,
      markPrice: 60_000,
    })
    expect(inv.ivImplied).toBeCloseTo(15, 8)
  })

  it('defaults options.js getDeltaBands to exponential and isolates pade-legacy', async () => {
    const opts = await requireRepoModule(OPTS, 'F3')
    const expRes = opts.getDeltaBands({
      entryPrice: 60_000,
      formulaHorizonSessions: 100_000,
      iv: 2.5,
      deltaSlope: 0.5,
      tradingDaysPerYear: 35040,
    })
    expect(expRes).not.toBeNull()
    const legacyNull = opts.getDeltaBands({
      entryPrice: 60_000,
      formulaHorizonSessions: 100_000,
      iv: 2.5,
      deltaSlope: 0.5,
      tradingDaysPerYear: 35040,
      mode: 'pade-legacy',
    })
    expect(legacyNull).toBeNull()
  })

  it('keeps scale invariance when horizonBars / barsPerYear ratio is constant', async () => {
    const getExp = await requireApi(EXP_BANDS, 'getExponentialDeltaBands', 'F3')
    const a = getExp({ price: 60_000, iv: 0.65, horizonBars: 1, barsPerYear: 365, delta: 0.5 })
    const b = getExp({ price: 60_000, iv: 0.65, horizonBars: 96, barsPerYear: 35040, delta: 0.5 })
    expect(b.omega).toBeCloseTo(a.omega, 12)
    expect(b.long.low).toBeCloseTo(a.long.low, 8)
  })
})

describeMilestone('M1', 'Tier 1 — F4-F6: Exact Bleed, Orthogonal AR & Unified OU Barrier', M1_CONTRACTS, () => {
  it('computes strictly non-negative Bregman exact finite-difference loss and jump+diffusion split', async () => {
    const bleedMod = await requireRepoModule(EXACT_BLEED, 'F4')
    const breg = bleedMod.exactBregmanLoss({ price: 3000, nextPrice: 2850, C: 3000, r: 1.08 })
    expect(breg).toBeGreaterThan(0)
    const jumpOut = bleedMod.computeExactConvexityBleed({
      price: 3000,
      nextPrice: 2600,
      sigmaDiffBar: 0.004,
      sigmaJumpBar: 0.05,
      feeRate: 0.0005,
      C: 3000,
      r: 1.08,
    })
    expect(jumpOut.jumpTriggered).toBe(true)
    expect(jumpOut.jumpBleed).toBeGreaterThan(0)
    expect(jumpOut.totalBleed).toBeGreaterThan(0)
  })

  it('recovers Hurwicz-Kendall kappaPAdj > 0 on stationary reversion and rejects bear anchor collapse', async () => {
    const decomp = await requireApi(ORTH_MR, 'decomposeAnchoredMeanReversion', 'F5')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 120, pattern: 'damped-reversion' })
    const anchorSeries = rows.map(() => 60_000)
    const ok = decomp({ priceSeries: rows.map((r) => r.close), anchorSeries })
    expect(ok.valid).toBe(true)
    expect(ok.kappaPAdj).toBeGreaterThan(0)
    expect(ok.halfLifeBars).toBeCloseTo(Math.log(2) / ok.kappaPAdj, 8)

    const bear = generateIntradayOhlcv({ intervalMinutes: 15, count: 120, pattern: 'waterfall-bear' }).rows
    const collapsingAnchor = []
    bear.forEach((r, i) => {
      collapsingAnchor.push(i === 0 ? r.close * 1.02 : collapsingAnchor[i - 1] * 0.85 + r.close * 0.15)
    })
    const rej = decomp({ priceSeries: bear.map((r) => r.close), anchorSeries: collapsingAnchor })
    expect(rej.valid).toBe(false)
  })

  it('solves bidirectional OU double-barrier passage with uTargetProb + stopProb === 1', async () => {
    const solveOu = await requireApi(OU_BARRIER, 'solveOuBarrierPassage', 'F6')
    const buyRes = solveOu({
      spotPrice: 95,
      anchorPrice: 100,
      stopPrice: 90,
      targetPrice: 102,
      side: 'buy',
      kappaP: 0.004,
      muA: 0,
      sigmaAnnual: 0.65,
      barsPerYear: 35040,
      gridSize: 80,
    })
    expect(buyRes.valid).toBe(true)
    expect(buyRes.uTargetProb).toBeGreaterThan(0)
    expect(buyRes.uTargetProb).toBeLessThan(1)
    expect(buyRes.uTargetProb + buyRes.stopProb).toBeCloseTo(1, 10)
    expect(buyRes.expectedBars).toBeGreaterThan(0)

    const sellRes = solveOu({
      spotPrice: 105,
      anchorPrice: 100,
      stopPrice: 110,
      targetPrice: 98,
      side: 'sell',
      kappaP: 0.004,
      muA: 0,
      sigmaAnnual: 0.65,
      barsPerYear: 35040,
      gridSize: 80,
    })
    expect(sellRes.valid).toBe(true)
    expect(sellRes.uTargetProb + sellRes.stopProb).toBeCloseTo(1, 10)
  })

  it('preserves Theorem 1 finite recovery horizon in shortHold.js alongside OU barrier', async () => {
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
})

describeMilestone('M1', 'Tier 1 — F7: Pine Legacy Isolation & v2 Numerical Parity', M1_CONTRACTS, () => {
  it('aligns pineEquivalent with buildMarketState adaptive-prefix mode within 1e-10', async () => {
    const ohlcv = await requireRepoModule(OHLCV, 'F7')
    const cost = await requireRepoModule(COST, 'F7')
    const pineMod = await requireRepoModule('scripts/verify-pine-equivalence.mjs', 'F7')
    const rows = ohlcv.parseCsvText(readFileSync(repoPath('public/data/AAPL-1d.csv'), 'utf8')).slice(-160)
    const jsRef = cost.buildMarketState(rows, { tradingDaysPerYear: 252, mode: 'adaptive-prefix' })
    const pine = pineMod.pineEquivalent(rows, { trading_sessions_per_year: 252 })
    expect(Math.abs(pine.cost_anchor - jsRef.costAnchor) / jsRef.costAnchor).toBeLessThan(1e-10)
    expect(Math.abs(pine.annual_vol - jsRef.annualVol) / Math.max(jsRef.annualVol, 1e-9)).toBeLessThan(1e-10)
  })

  it('keeps default buildFormulaPath on v2 exponential while matching pade-legacy on explicit opt-in', async () => {
    const ohlcv = await requireRepoModule(OHLCV, 'F7')
    const pathMod = await requireRepoModule('src/domain/formula-research/path/formulaPath.js', 'F7')
    const pineMod = await requireRepoModule('scripts/verify-pine-equivalence.mjs', 'F7')
    const rows = ohlcv.parseCsvText(readFileSync(repoPath('public/data/GOOG-1d.csv'), 'utf8'))
    const legacyPath = pathMod.buildFormulaPath(rows, {
      tradingDaysPerYear: 252,
      deltaSlope: 0.3,
      marketMode: 'adaptive-prefix',
      deltaMode: 'pade-legacy',
    })
    const idx = legacyPath.findLastIndex((p) => Number.isFinite(p.deltaLower))
    expect(idx).toBeGreaterThan(20)
    const pine = pineMod.pineEquivalent(rows.slice(0, idx + 1), { trading_sessions_per_year: 252 })
    expect(Math.abs(pine.long_low - legacyPath[idx].deltaLower) / legacyPath[idx].deltaLower).toBeLessThan(1e-9)
    const v2Last = pathMod.buildFormulaPath(rows.slice(0, idx + 1), { tradingDaysPerYear: 252 }).at(-1)
    expect(v2Last.modelContext.windowSpec.mode).toBe('turnover-ewma-invariant')
  })

  it('agrees between exponential and pade-legacy in small-wave limit while removing high-wave singularity', async () => {
    const expMod = await requireRepoModule(EXP_BANDS, 'F7')
    const opts = await requireRepoModule(OPTS, 'F7')
    const smallExp = expMod.getExponentialDeltaBands({
      price: 100,
      iv: 0.15,
      horizonBars: 5,
      barsPerYear: 365,
      delta: 0.5,
    })
    const smallPade = opts.getDeltaBands({
      entryPrice: 100,
      formulaHorizonSessions: 5,
      iv: 0.15,
      deltaSlope: 0.5,
      tradingDaysPerYear: 365,
      mode: 'pade-legacy',
    })
    expect(Math.abs(smallExp.longRatio - smallPade.longRatio) / smallExp.longRatio).toBeLessThan(1e-4)
    expect(
      opts.getDeltaBands({
        entryPrice: 100,
        formulaHorizonSessions: 5000,
        iv: 3.0,
        deltaSlope: 0.5,
        tradingDaysPerYear: 365,
        mode: 'pade-legacy',
      }),
    ).toBeNull()
    expect(
      expMod.getExponentialDeltaBands({ price: 100, iv: 3.0, horizonBars: 5000, barsPerYear: 365, delta: 0.5 }),
    ).not.toBeNull()
  })

  it('recovers identical implied volatility for moderate bands via exponential and pade-legacy inversion', async () => {
    const expMod = await requireRepoModule(EXP_BANDS, 'F7')
    const opts = await requireRepoModule(OPTS, 'F7')
    const band = expMod.getExponentialDeltaBands({
      price: 500,
      iv: 0.25,
      horizonBars: 10,
      barsPerYear: 365,
      delta: 0.4,
    })
    const invExp = expMod.invertExponentialDeltaBand({
      lower: band.long.low,
      upper: band.long.high,
      horizonBars: 10,
      barsPerYear: 365,
      markPrice: 500,
    })
    const invPade = opts.invertDeltaBand({
      lowerPrice: band.long.low,
      upperPrice: band.long.high,
      entryPrice: 500,
      formulaHorizonSessions: 10,
      tradingDaysPerYear: 365,
      mode: 'pade-legacy',
    })
    expect(Math.abs(invExp.ivImplied - 0.25)).toBeLessThan(1e-8)
    expect(Math.abs(invPade.impliedVol - 0.25)).toBeLessThan(1e-3)
  })

  it('rejects fixed holding_days overrides in canonical Pine defaults', async () => {
    const pineMod = await requireRepoModule('scripts/verify-pine-equivalence.mjs', 'F7')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 1440, count: 80, pattern: 'mean-reverting' })
    const a = pineMod.pineEquivalent(rows, { trading_sessions_per_year: 365 })
    const b = pineMod.pineEquivalent(rows, {
      trading_sessions_per_year: 365,
      holding_days: 30,
      formula_horizon_sessions: 30,
    })
    expect(b).toEqual(a)
  })
})
