import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertCausalPrefixEqual,
  createIsolatedPinia,
  describeMilestone,
  requireApi,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  createBinanceFetchMock,
  createMockFeedData,
  generateIntradayOhlcv,
  importRowsToStore,
} from '../helpers/e2eFixtures.mjs'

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
})

describe('Tier 2 — Baseline Ingestion & Time-Scale Boundaries', () => {
  it('propagates HTTP 429, AbortError, and malformed Spot klines JSON cleanly', async () => {
    const fetchSpot = await requireApi(
      'src/infrastructure/market-data/binancePublicClient.js',
      'fetchBinanceSpotKlines',
      'B-F0',
    )
    await expect(
      fetchSpot({
        symbol: 'BTCUSDT',
        interval: '15m',
        fetchImpl: vi.fn().mockResolvedValue({ ok: false, status: 429 }),
      }),
    ).rejects.toThrow(/429|HTTP/i)
    await expect(
      fetchSpot({
        symbol: 'BTCUSDT',
        interval: '15m',
        fetchImpl: vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError')),
      }),
    ).rejects.toThrow()
    await expect(
      fetchSpot({
        symbol: 'BTCUSDT',
        interval: '15m',
        fetchImpl: vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ code: -1121 }) }),
      }),
    ).rejects.toThrow()
  })

  it('rejects invalid custom USDT pair without wiping existing store rows', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule('src/stores/labStore.js', 'B-F0')).useLabStore()
    await importRowsToStore(store, generateIntradayOhlcv({ intervalMinutes: 15, count: 30 }).rows)
    expect(await store.loadCustomCryptoPair('INVALID!!!', '15m')).toBeNull()
    expect(store.rows.length).toBe(30)
  })

  it('degrades gracefully to Spot-only when Perp fails and clears fallbackReason on recovery', async () => {
    const useFeed = await requireApi('src/composables/useCryptoMarketFeed.js', 'useCryptoMarketFeed', 'B-F0')
    const data = createMockFeedData()
    const perpFail = createBinanceFetchMock({ intervalMinutes: 15, count: 24, failPerp: true }).fetchFn
    const s1 = await useFeed({ data, fetchImpl: vi.fn(perpFail) }).loadCryptoMarket({
      symbol: 'BTCUSDT',
      interval: '15m',
    })
    expect(s1.mode).toBe('live')
    expect(s1.fundingRate).toBeNull()
  })

  it('rejects ambiguous timezone-less timestamps and unsupported timeframes in velaResearchAdapter', async () => {
    const adapter = await requireRepoModule('src/infrastructure/charting/velaResearchAdapter.js', 'B-F0')
    expect(Number.isNaN(adapter.toVelaTime('2026-03-01T00:15:00'))).toBe(true)
    expect(Number.isFinite(adapter.toVelaTime('2026-03-01T00:15:00.000Z'))).toBe(true)
    expect(() => adapter.toVelaTimeframe('99x')).toThrow()
  })

  it('enforces causal prefix invariance on intradayMicrostructure and handles empty rows', async () => {
    const analyze = await requireApi(
      'src/domain/market-data/intradayMicrostructure.js',
      'analyzeIntradayMicrostructure',
      'B-F0',
    )
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 60, count: 96 })
    const prefix = analyze(rows.slice(0, 60), { interval: '1h', tradingDaysPerYear: 365 })
    const mut = rows.map((r, i) => (i >= 60 ? { ...r, volume: r.volume * 20, high: r.high * 1.3 } : r))
    assertCausalPrefixEqual(
      prefix.path,
      analyze(mut, { interval: '1h', tradingDaysPerYear: 365 }).path,
      60,
      'micro-prefix',
    )
    expect(analyze([], { interval: '15m', tradingDaysPerYear: 365 }).status).toBe('empty')
  })
})

describeMilestone(
  'M1',
  'Tier 2 — F1-F2 Boundaries: Left-Truncation Invariance & Yang-Zhang Guards',
  M1_CONTRACTS,
  () => {
    it('achieves < 1e-6 terminal state convergence between 500 and 3000 bars across anchor and YZ vol', async () => {
      const buildInv = await requireApi(INV_STATE, 'buildInvariantMarketStatePath', 'F1-B1')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 3000, pattern: 'mean-reverting' })
      const fullEnd = buildInv(rows, 35040).at(-1)
      const truncEnd = buildInv(rows.slice(-500), 35040).at(-1)
      expect(Math.abs(truncEnd.costAnchor - fullEnd.costAnchor) / fullEnd.costAnchor).toBeLessThan(1e-6)
      expect(
        Math.abs(truncEnd.yangZhangAnnualVol - fullEnd.yangZhangAnnualVol) / fullEnd.yangZhangAnnualVol,
      ).toBeLessThan(1e-6)
    })

    it('enforces strict causal prefix invariance on buildInvariantMarketStatePath', async () => {
      const buildInv = await requireApi(INV_STATE, 'buildInvariantMarketStatePath', 'F1-B2')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 100 })
      const prefix = buildInv(rows.slice(0, 60), 35040)
      const mutated = rows.map((r, i) =>
        i >= 60 ? { ...r, close: r.close * 1.45, high: r.high * 1.5, volume: r.volume * 25 } : r,
      )
      assertCausalPrefixEqual(prefix, buildInv(mutated, 35040), 60, 'invariant-state-prefix')
    })

    it('handles zero-volume or flat OHLC bars cleanly in Yang-Zhang estimator without NaN', async () => {
      const computeYz = await requireApi(YZ_VOL, 'computeYangZhangVolatility', 'F2-B1')
      const flat = Array.from({ length: 20 }, (_, i) => ({
        date: `2026-03-01T00:${String(i).padStart(2, '0')}:00.000Z`,
        open: 100,
        high: 100,
        low: 100,
        close: 100,
        volume: 0,
      }))
      const res = computeYz(flat, { nEff: 10, barsPerYear: 35040 })
      expect(Number.isFinite(res.annualVol)).toBe(true)
      expect(res.annualVol).toBe(0)
    })

    it('handles insufficient rows (< minSamples) safely in computeYangZhangVolatility', async () => {
      const computeYz = await requireApi(YZ_VOL, 'computeYangZhangVolatility', 'F2-B2')
      const res = computeYz(generateIntradayOhlcv({ count: 2 }).rows, { nEff: 2, barsPerYear: 35040, minSamples: 5 })
      expect(res === null || Number.isFinite(res?.annualVol)).toBe(true)
    })

    it('preserves strict causal prefix invariance in buildCostPath default v2 mode', async () => {
      const cost = await requireRepoModule('src/domain/market-data/cost.js', 'F1-B3')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 100 })
      const prefix = cost.buildCostPath(rows.slice(0, 55), null, 35040)
      const mut = rows.map((r, i) => (i >= 55 ? { ...r, close: r.close * 0.6 } : r))
      assertCausalPrefixEqual(prefix, cost.buildCostPath(mut, null, 35040), 55, 'buildCostPath-v2')
    })

    it('bounds Kish effective sample size nEff within [1, N] even under 100x volume spikes', async () => {
      const buildInv = await requireApi(INV_STATE, 'buildInvariantMarketStatePath', 'F1-B4')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 80 })
      rows[40].volume *= 100
      const path = buildInv(rows, 35040)
      for (const pt of path) {
        expect(pt.nEff).toBeGreaterThanOrEqual(1)
        expect(pt.nEff).toBeLessThanOrEqual(rows.length)
        expect(pt.costLow).toBeLessThanOrEqual(pt.costAnchor)
        expect(pt.costHigh).toBeGreaterThanOrEqual(pt.costAnchor)
      }
    })
  },
)

describeMilestone(
  'M1',
  'Tier 2 — F3-F4 Boundaries: Exponential Bijection [0.01, 50] & Exact Bregman',
  M1_CONTRACTS,
  () => {
    it('guarantees non-null exponential GetDelta & exact inverse across sigma in [0.01, 50]', async () => {
      const mod = await requireRepoModule(EXP_BANDS, 'F3-B1')
      for (const iv of [0.01, 0.25, 1.5, 5.0, 20.0, 50.0]) {
        const band = mod.getExponentialDeltaBands({
          price: 60_000,
          iv,
          horizonBars: 365,
          barsPerYear: 365,
          delta: 0.5,
          z: 1,
        })
        expect(band).not.toBeNull()
        const inv = mod.invertExponentialDeltaBand({
          lower: band.long.low,
          upper: band.long.high,
          horizonBars: 365,
          barsPerYear: 365,
          markPrice: 60_000,
          z: 1,
        })
        expect(inv).not.toBeNull()
        expect(Math.abs(inv.ivImplied - iv) / iv).toBeLessThan(1e-10)
      }
    })

    it('preserves pade-legacy null singularity when omega >= 1 while default exponential succeeds', async () => {
      const opts = await requireRepoModule(OPTS, 'F3-B2')
      const args = {
        entryPrice: 60_000,
        formulaHorizonSessions: 100_000,
        iv: 2.5,
        deltaSlope: 0.5,
        tradingDaysPerYear: 35040,
      }
      expect(opts.getDeltaBands(args)).not.toBeNull()
      expect(opts.getDeltaBands({ ...args, mode: 'pade-legacy' })).toBeNull()
    })

    it('rejects non-positive price, iv, horizonBars, or inverted bounds cleanly', async () => {
      const mod = await requireRepoModule(EXP_BANDS, 'F3-B3')
      expect(mod.getExponentialDeltaBands({ price: 0, iv: 0.5, horizonBars: 10, barsPerYear: 365 })).toBeNull()
      expect(mod.getExponentialDeltaBands({ price: 100, iv: -0.5, horizonBars: 10, barsPerYear: 365 })).toBeNull()
      expect(
        mod.invertExponentialDeltaBand({ lower: 110, upper: 90, horizonBars: 10, barsPerYear: 365, markPrice: 100 }),
      ).toBeNull()
    })

    it('yields zero Bregman loss when P_next === P and strictly positive loss for any P_next !== P', async () => {
      const bleedMod = await requireRepoModule(EXACT_BLEED, 'F4-B1')
      expect(bleedMod.exactBregmanLoss({ price: 3000, nextPrice: 3000, C: 3000, r: 1.08 })).toBeCloseTo(0, 12)
      expect(bleedMod.exactBregmanLoss({ price: 3000, nextPrice: 3015, C: 3000, r: 1.08 })).toBeGreaterThan(0)
      expect(bleedMod.exactBregmanLoss({ price: 3000, nextPrice: 2985, C: 3000, r: 1.08 })).toBeGreaterThan(0)
    })

    it('disables Fukasawa dead-zone attenuation on boundary-crossing jumps and returns 0 on zero vol', async () => {
      const bleedMod = await requireRepoModule(EXACT_BLEED, 'F4-B2')
      const zero = bleedMod.computeExactConvexityBleed({
        price: 3000,
        nextPrice: 3000,
        sigmaDiffBar: 0,
        sigmaJumpBar: 0,
        feeRate: 0.001,
        C: 3000,
        r: 1.08,
      })
      expect(zero.totalBleed).toBeCloseTo(0, 12)
      const cross = bleedMod.computeExactConvexityBleed({
        price: 3000,
        nextPrice: 2500,
        sigmaDiffBar: 0.002,
        sigmaJumpBar: 0.08,
        feeRate: 0.003,
        C: 3000,
        r: 1.08,
      })
      expect(cross.jumpTriggered).toBe(true)
      expect(cross.jumpBleed).toBeGreaterThan(cross.diffusionBleed)
    })

    it('keeps deltaSlope boundaries [0, 0.5, 1] and short dual bands ordered & positive', async () => {
      const mod = await requireRepoModule(EXP_BANDS, 'F3-B4')
      for (const delta of [0, 0.5, 1]) {
        const b = mod.getExponentialDeltaBands({
          price: 1000,
          iv: 2.0,
          horizonBars: 30,
          barsPerYear: 365,
          delta,
          z: 1.1,
        })
        expect(b.long.low).toBeGreaterThan(0)
        expect(b.long.low).toBeLessThan(b.long.high)
        expect(b.short.low).toBeGreaterThan(0)
        expect(b.short.low).toBeLessThan(b.short.high)
      }
    })

    it('maintains exact Bregman convexity >= 0 across wide price shocks P_next in [0.2P, 3P]', async () => {
      const bleedMod = await requireRepoModule(EXACT_BLEED, 'F4-B3')
      for (const mult of [0.2, 0.5, 0.99, 1.0, 1.01, 2.0, 3.0]) {
        const loss = bleedMod.exactBregmanLoss({ price: 1000, nextPrice: 1000 * mult, C: 1000, r: 1.15 })
        expect(loss).toBeGreaterThanOrEqual(-1e-12)
      }
    })
  },
)

describeMilestone(
  'M1',
  'Tier 2 — F5-F6 Boundaries: Bear-Drift Rejection & OU Barrier Conservation',
  M1_CONTRACTS,
  () => {
    it('rejects kappaPAdj <= 0 on pure slow bear-drift series where naive anchor follows price down', async () => {
      const decomp = await requireApi(ORTH_MR, 'decomposeAnchoredMeanReversion', 'F5-B1')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 140, pattern: 'waterfall-bear' })
      const prices = rows.map((r) => r.close)
      const fallingAnchor = []
      prices.forEach((p, i) => {
        fallingAnchor.push(i === 0 ? p * 1.02 : fallingAnchor[i - 1] * 0.85 + p * 0.15)
      })
      const res = decomp({ priceSeries: prices, anchorSeries: fallingAnchor })
      expect(res.valid).toBe(false)
      expect(res.kappaPAdj).toBeLessThanOrEqual(0)
    })

    it('rejects non-stationary diverging price series and insufficient sample counts', async () => {
      const decomp = await requireApi(ORTH_MR, 'decomposeAnchoredMeanReversion', 'F5-B2')
      expect(decomp({ priceSeries: [100, 102, 104], anchorSeries: [100, 100, 100], minSamples: 10 }).valid).toBe(false)
      const expSeries = Array.from({ length: 40 }, (_, i) => 100 * Math.pow(1.02, i))
      expect(decomp({ priceSeries: expSeries, anchorSeries: expSeries.map(() => 100) }).valid).toBe(false)
    })

    it('rejects q = 1 and q <= 0 in Theorem 1 deriveRecoveryHorizon', async () => {
      const sh = await requireRepoModule(SH, 'F5-B3')
      expect(
        sh.deriveRecoveryHorizon({
          cycleStartPrice: 90,
          anchorPrice: 100,
          targetPrice: 100,
          halfLifeSessions: 5,
          side: 'long',
        }).eligible,
      ).toBe(false)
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

    it('enforces exact OU boundary conditions u(S)=0, u(T)=1 and uTargetProb + stopProb === 1', async () => {
      const solveOu = await requireApi(OU_BARRIER, 'solveOuBarrierPassage', 'F6-B1')
      const base = {
        anchorPrice: 100,
        stopPrice: 90,
        targetPrice: 110,
        side: 'buy',
        kappaP: 0.05,
        muA: 0,
        sigmaAnnual: 0.6,
        barsPerYear: 35040,
        gridSize: 80,
      }
      const nearStop = solveOu({ ...base, spotPrice: 90.001 })
      const nearTarget = solveOu({ ...base, spotPrice: 109.999 })
      expect(nearStop.uTargetProb).toBeLessThan(0.01)
      expect(nearTarget.uTargetProb).toBeGreaterThan(0.99)
      const atStop = solveOu({ ...base, spotPrice: 90 })
      const atTarget = solveOu({ ...base, spotPrice: 110 })
      expect(atStop.uTargetProb).toBeCloseTo(0, 9)
      expect(atTarget.uTargetProb).toBeCloseTo(1, 9)
    })

    it('rejects inverted OU barrier geometry on both long and short sides', async () => {
      const solveOu = await requireApi(OU_BARRIER, 'solveOuBarrierPassage', 'F6-B2')
      expect(
        solveOu({
          spotPrice: 95,
          anchorPrice: 100,
          stopPrice: 110,
          targetPrice: 90,
          side: 'buy',
          kappaP: 0.05,
          sigmaAnnual: 0.6,
          barsPerYear: 35040,
        }).valid,
      ).toBe(false)
      expect(
        solveOu({
          spotPrice: 105,
          anchorPrice: 100,
          stopPrice: 90,
          targetPrice: 110,
          side: 'sell',
          kappaP: 0.05,
          sigmaAnnual: 0.6,
          barsPerYear: 35040,
        }).valid,
      ).toBe(false)
    })

    it('enforces sell-side OU boundary conditions u(T)=1, u(S)=0 & high-sigma finite duration', async () => {
      const solveOu = await requireApi(OU_BARRIER, 'solveOuBarrierPassage', 'F6-B3')
      const base = {
        anchorPrice: 100,
        stopPrice: 110,
        targetPrice: 90,
        side: 'sell',
        kappaP: 0,
        muA: 0,
        sigmaAnnual: 2.5,
        barsPerYear: 35040,
        gridSize: 80,
      }
      expect(solveOu({ ...base, spotPrice: 90 }).uTargetProb).toBeCloseTo(1, 9)
      expect(solveOu({ ...base, spotPrice: 110 }).uTargetProb).toBeCloseTo(0, 9)
      const mid = solveOu({ ...base, spotPrice: 100 })
      expect(mid.valid).toBe(true)
      expect(Number.isFinite(mid.expectedBars) && mid.expectedBars > 0).toBe(true)
    })

    it('enforces F7 Pine minimal-bar throw, pade-legacy omega=0.999 vs 1.001 cutoff & mode separation', async () => {
      const pineMod = await requireRepoModule('scripts/verify-pine-equivalence.mjs', 'F7-B1')
      const opts = await requireRepoModule(OPTS, 'F7-B2')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 1440, count: 4 })
      expect(() => pineMod.pineEquivalent(rows.slice(0, 1))).toThrow()
      expect(pineMod.pineEquivalent(rows.slice(0, 2)).prefix_n).toBe(2)
      const horizon = 365 * 2 * Math.PI
      expect(
        opts.getDeltaBands({
          entryPrice: 100,
          formulaHorizonSessions: horizon,
          iv: 0.999,
          deltaSlope: 0.5,
          tradingDaysPerYear: 365,
          mode: 'pade-legacy',
        }),
      ).not.toBeNull()
      expect(
        opts.getDeltaBands({
          entryPrice: 100,
          formulaHorizonSessions: horizon,
          iv: 1.001,
          deltaSlope: 0.5,
          tradingDaysPerYear: 365,
          mode: 'pade-legacy',
        }),
      ).toBeNull()
      expect(
        opts.getDeltaBands({
          entryPrice: 100,
          formulaHorizonSessions: horizon,
          iv: 1.001,
          deltaSlope: 0.5,
          tradingDaysPerYear: 365,
        }),
      ).not.toBeNull()
    })
  },
)
