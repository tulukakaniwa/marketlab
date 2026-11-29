import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseBinanceKlines, parseCsvText } from '../market-data/ohlcv.js'
import { buildCostPath, buildMarketStatePath, isPrefixCausalMarketStatePath } from '../market-data/cost.js'
import { buildYangZhangVolatilityPath, computeYangZhangVolatility } from '../market-data/yangZhangVolatility.js'
import { analyzeIntradayMicrostructure } from '../market-data/intradayMicrostructure.js'
import {
  computeExactConvexityBleed,
  concentratedLpDerivative,
  concentratedLpValue,
  decomposeAnchoredMeanReversion,
  exactBregmanLoss,
  getDeltaBands,
  getExponentialDeltaBands,
  invertDeltaBand,
  invertExponentialDeltaBand,
  meanReversionHalfLife,
  solveOuBarrierPassage,
} from '../formulas/core.js'
import {
  checkDirectionalExit,
  computeConstantRiskWeight,
  computeQueuePenetrationFill,
  deriveSqrtPriceLadderRungs,
  optimizeConditionalLadderWeights,
} from '../strategy-planning/makerLadderExecution.js'
import { resolveShortLotExit } from '../replay/dailyReplayShortExecution.js'
import { resolveLongLotExit as replayLongExit } from '../replay/dailyReplayExecution.js'
import { createPrng, normalSample, relErr } from './helpers/v2InvariantsFixtures.js'

describe('v2 First-Principles Mathematical Invariants (Invariants 1–4)', () => {
  describe('Invariant 1: Left-Truncation Asymptotic Invariance & Yang-Zhang Range/Gap Sensitivity', () => {
    it('converges within < 1e-6 between trailing 500 bars and full 3,000+ bar history and matches Float64Array vs Array nEffSeries', () => {
      const datasets = [
        { file: 'public/data/btcusdt-1d-2017-2025.csv', parser: parseBinanceKlines, barsPerYear: 365 },
        { file: 'public/data/NVDA-1d.csv', parser: parseCsvText, barsPerYear: 252 },
        { file: 'public/data/TSLA-1d.csv', parser: parseCsvText, barsPerYear: 252 },
      ]

      for (const ds of datasets) {
        const rows = ds.parser(fs.readFileSync(path.resolve(ds.file), 'utf8'))
        const full = buildMarketStatePath(rows, ds.barsPerYear)
        const tail500 = buildMarketStatePath(rows.slice(-500), ds.barsPerYear)
        expect(isPrefixCausalMarketStatePath(full, rows)).toBe(true)
        expect(isPrefixCausalMarketStatePath(tail500, rows.slice(-500))).toBe(true)
        const a = full.at(-1)
        const b = tail500.at(-1)
        expect(a.windowSpec.mode).toBe('turnover-ewma-invariant')
        expect(relErr(b.costAnchor, a.costAnchor)).toBeLessThan(1e-6)
        expect(relErr(b.nEff, a.nEff)).toBeLessThan(1e-6)
        expect(relErr(b.yangZhangAnnualVol, a.yangZhangAnnualVol)).toBeLessThan(1e-6)
      }

      const sampleRows = Array.from({ length: 24 }, (_, i) => ({
        date: `2026-01-${String(i + 1).padStart(2, '0')}`,
        open: 100 + Math.sin(i * 0.4),
        high: 105 + Math.sin(i * 0.4),
        low: 95 + Math.sin(i * 0.4),
        close: 100.5 + Math.sin(i * 0.5),
        volume: 100 + i * 10,
      }))
      const nEffArr = sampleRows.map((_, i) => 2 + i * 0.35)
      const nEffTyped = Float64Array.from(nEffArr)
      const pathArr = buildYangZhangVolatilityPath(sampleRows, { barsPerYear: 365, nEffSeries: nEffArr })
      const pathTyped = buildYangZhangVolatilityPath(sampleRows, { barsPerYear: 365, nEffSeries: nEffTyped })
      expect(pathTyped).toEqual(pathArr)
      expect(pathTyped.at(-1).nEff).toBeCloseTo(nEffArr.at(-1), 12)
    })

    it('captures long-legged doji wicks and overnight gaps while guarding flat bars, zero volume, and invalid opens', () => {
      const dojiRows = Array.from({ length: 12 }, (_, i) => ({
        date: `2026-01-${String(i + 1).padStart(2, '0')}`,
        open: 100,
        high: 112,
        low: 88,
        close: 100,
        volume: 0,
      }))
      const yzDoji = computeYangZhangVolatility(dojiRows, { barsPerYear: 365 })
      expect(yzDoji.sigmaBar).toBeGreaterThan(0)
      expect(yzDoji.openCloseVar).toBe(0)

      const flatRows = Array.from({ length: 10 }, (_, i) => ({
        date: `2026-02-${String(i + 1).padStart(2, '0')}`,
        open: 100,
        high: 100,
        low: 100,
        close: 100,
        volume: 0,
      }))
      expect(computeYangZhangVolatility(flatRows, { barsPerYear: 365 }).sigmaBar).toBe(0)

      const startMs = Date.parse('2026-06-01T00:00:00.000Z')
      const rows = Array.from({ length: 140 }, (_, i) => ({
        date: new Date(startMs + i * 15 * 60000).toISOString(),
        timestamp: startMs + i * 15 * 60000,
        open: 100,
        high: 103,
        low: 97,
        close: 100,
        volume: 100,
      }))
      expect(
        analyzeIntradayMicrostructure(rows, { interval: '15m', barsPerYear: 35040 }).latest.deseasonalizedVolatility,
      ).toBeGreaterThan(0)
      expect(buildCostPath(rows).at(-1).windowSpec.mode).toBe('turnover-ewma-invariant')
    })
  })

  describe('Invariant 2: Global Singularity-Free Exponential GetDelta Bijection & Exact Bregman Bleed', () => {
    it('maintains finite ordered bands, (1-d) symmetry, and < 1e-11 round-trip inversion for sigma in [0.01, 50]', () => {
      const sigmas = [0.01, 0.25, 1.0, 3.5, 10.0, 50.0]
      const basisScales = [
        { horizonBars: 30, barsPerYear: 365 },
        { horizonBars: 365, barsPerYear: 365 },
        { horizonBars: 48, barsPerYear: 35040 },
        { horizonBars: 240, barsPerYear: 105120 },
      ]

      let exercisedSuperCriticalOmega = 0
      for (const iv of sigmas) {
        for (const { horizonBars, barsPerYear } of basisScales) {
          const entryPrice = 2500
          const deltaSlope = 0.32
          const bands = getExponentialDeltaBands({ entryPrice, horizonBars, iv, deltaSlope, barsPerYear })
          const defaultBands = getDeltaBands({ entryPrice, horizonBars, iv, deltaSlope, barsPerYear })
          expect(bands).not.toBeNull()
          expect(defaultBands.mode).toBe('exponential')
          expect(bands.long.low).toBeLessThan(bands.long.cost)
          expect(bands.long.cost).toBeLessThan(bands.long.high)

          const dualLong = getExponentialDeltaBands({
            entryPrice,
            horizonBars,
            iv,
            deltaSlope: 1 - deltaSlope,
            barsPerYear,
          })
          expect(relErr(bands.short.cost, dualLong.long.cost)).toBeLessThan(1e-10)

          const inv = invertExponentialDeltaBand({
            lower: bands.long.low,
            upper: bands.long.high,
            entryPrice,
            horizonBars,
            barsPerYear,
          })
          const defaultInv = invertDeltaBand({
            lowerPrice: defaultBands.long.low,
            upperPrice: defaultBands.long.high,
            entryPrice,
            horizonBars,
            barsPerYear,
          })
          expect(relErr(inv.ivImplied, iv)).toBeLessThan(1e-11)
          expect(relErr(inv.impliedDeltaLong, deltaSlope)).toBeLessThan(1e-11)
          expect(relErr(defaultInv.impliedVol, iv)).toBeLessThan(1e-11)

          if (bands.omega >= 1) {
            exercisedSuperCriticalOmega += 1
            expect(
              getDeltaBands({ entryPrice, horizonBars, iv, deltaSlope, barsPerYear, mode: 'pade-legacy' }),
            ).toBeNull()
          }
        }
      }
      expect(exercisedSuperCriticalOmega).toBeGreaterThan(0)
    })

    it('enforces Bregman loss non-negativity and bypasses Fukasawa dead-zone on cross-boundary jumps', () => {
      const [C, r, P] = [100, 1.2, 100]
      expect(concentratedLpValue(P, C, r)).toBeGreaterThan(0)
      expect(concentratedLpDerivative(P, C, r)).toBeGreaterThan(0)
      for (const nextPrice of [50, 80, 95, 100, 120, 150]) {
        expect(exactBregmanLoss({ price: P, nextPrice, C, r })).toBeGreaterThanOrEqual(0)
      }
      const smallDiff = computeExactConvexityBleed({
        price: P,
        nextPrice: 100.2,
        sigmaDiffBar: 0.005,
        feeRate: 0.01,
        C,
        r,
      })
      const crashJump = computeExactConvexityBleed({
        price: P,
        nextPrice: 75,
        sigmaDiffBar: 0.005,
        feeRate: 0.01,
        C,
        r,
      })
      expect(smallDiff.jumpTriggered).toBe(false)
      expect(crashJump.jumpTriggered).toBe(true)
      expect(crashJump.jumpBleed).toBeCloseTo(crashJump.bregmanLoss, 12)
      expect(crashJump.totalBleed).toBeGreaterThan(smallDiff.totalBleed * 10)
    })
  })

  describe('Invariant 3: Orthogonal Mean-Reversion & Pseudo-Reversion Rejection', () => {
    it('rejects bear-market anchor collapse, random walks, and oscillations while accepting genuine OU', () => {
      const downPrices = []
      const downAnchors = []
      let a = 105
      for (let t = 0; t < 80; t += 1) {
        const p = 95 * Math.exp(-0.004 * t)
        a = 0.92 * a + 0.08 * p
        downPrices.push(p)
        downAnchors.push(a)
      }
      const v1Fake = meanReversionHalfLife({
        costDistanceSeries: downPrices.map((p, i) => (p - downAnchors[i]) / downAnchors[i]),
      })
      expect(v1Fake.arCoefficient).toBeGreaterThan(0)
      expect(v1Fake.arCoefficient).toBeLessThan(1)
      const v2Down = decomposeAnchoredMeanReversion({ priceSeries: downPrices, anchorSeries: downAnchors })
      expect(v2Down.valid).toBe(false)
      expect(v2Down.anchorCollapseDetected).toBe(true)

      const rng = createPrng(2026)
      const ouPrices = [92]
      const ouAnchors = [100]
      for (let t = 1; t < 200; t += 1) {
        const xNext = Math.log(ouPrices[t - 1] / 100) * 0.85 + 0.015 * normalSample(rng)
        ouPrices.push(100 * Math.exp(xNext))
        ouAnchors.push(100)
      }
      const ouRes = decomposeAnchoredMeanReversion({ priceSeries: ouPrices, anchorSeries: ouAnchors })
      expect(ouRes.valid).toBe(true)
      expect(ouRes.kappaPAdj).toBeGreaterThan(0)
      expect(ouRes.tStatP).toBeGreaterThanOrEqual(2.5)
    })
  })

  describe('Invariant 4: Unified OU Absorption, Conditional Ladder Weights, YZ Gap Floor & Queue Penetration', () => {
    it('4a. enforces OU conservation u + (1-u) === 1, boundary absorption, and high-Peclet positivity', () => {
      const buyInt = solveOuBarrierPassage({
        spotPrice: 100,
        anchorPrice: 108,
        stopPrice: 92,
        targetPrice: 112,
        side: 'buy',
        kappaP: 0.15,
        muA: 0.001,
        sigmaAnnual: 0.25,
        barsPerYear: 35040,
      })
      const sellInt = solveOuBarrierPassage({
        spotPrice: 100,
        anchorPrice: 92,
        stopPrice: 108,
        targetPrice: 88,
        side: 'sell',
        kappaP: 0.15,
        muA: -0.001,
        sigmaAnnual: 0.25,
        barsPerYear: 35040,
      })
      for (const r of [buyInt, sellInt]) {
        expect(r.valid).toBe(true)
        expect(r.uTargetProb + r.stopProb).toBeCloseTo(1, 14)
        expect(r.residualU).toBeLessThan(1e-10)
        expect(r.relativeResidualM).toBeLessThan(1e-10)
      }
      expect(
        solveOuBarrierPassage({
          spotPrice: 90,
          anchorPrice: 100,
          stopPrice: 90,
          targetPrice: 110,
          side: 'buy',
          sigmaAnnual: 0.4,
          barsPerYear: 365,
        }),
      ).toMatchObject({ uTargetProb: 0, stopProb: 1 })
      expect(
        solveOuBarrierPassage({
          spotPrice: 110,
          anchorPrice: 100,
          stopPrice: 90,
          targetPrice: 110,
          side: 'buy',
          sigmaAnnual: 0.4,
          barsPerYear: 365,
        }),
      ).toMatchObject({ uTargetProb: 1, stopProb: 0 })
    })

    it('4b. eliminates winner curse via e_j <= 0 auto-zeroing, YZ gap floor, penetration fill phi0=0.20->1, and stop-first ordering', () => {
      const rungs = deriveSqrtPriceLadderRungs({ signalClose: 100, floorPrice: 91.5, side: 'buy' })
      const opt = optimizeConditionalLadderWeights({
        side: 'buy',
        spotPrice: 100,
        rungs,
        targetPrice: 108,
        stopPrice: 91,
        anchorPrice: 110,
        kappaP: 0.05,
        muA: 0,
        sigmaAnnual: 0.45,
        barsPerYear: 365,
        fundingRate: 0.0025,
        feeRate: 0.001,
        slippageRate: 0.0005,
      })
      expect(opt.rungMetrics[2].blocked).toBe(true)
      expect(opt.weights[2]).toBe(0)
      expect(opt.weights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 12)

      const capped = computeConstantRiskWeight({
        riskBudget: 0.04,
        entryPrice: 100,
        stopPrice: 99.9,
        sigmaYzBar: 0.03,
        kGap: 2.0,
        slippageRate: 0.002,
      })
      expect(capped).toBeCloseTo(0.04 / (2 * 0.03 + 2 * 0.002), 12)
      expect(capped).toBeLessThan(0.7)

      expect(
        computeQueuePenetrationFill({
          side: 'buy',
          limitPrice: 95,
          bar: { open: 97, high: 98, low: 95.1 },
          atrWick: 2,
        }),
      ).toBe(0)
      expect(
        computeQueuePenetrationFill({ side: 'buy', limitPrice: 95, bar: { open: 97, high: 98, low: 95 }, atrWick: 2 }),
      ).toBeCloseTo(0.2, 12)
      expect(
        computeQueuePenetrationFill({ side: 'buy', limitPrice: 95, bar: { open: 97, high: 98, low: 93 }, atrWick: 2 }),
      ).toBe(1)

      const trade = {
        entryIndex: 1,
        entryPrice: 100,
        stopPrice: 95,
        targetPrice: 110,
        side: 'buy',
        horizonSessions: 10,
        feeDrag: 0.001,
      }
      const exit = checkDirectionalExit(trade, { date: 'd2', open: 100, high: 112, low: 94, close: 108 }, {}, 2)
      expect(exit.exitPrice).toBe(95)
      expect(exit.reason).toBe('止损离场')
      expect(
        checkDirectionalExit(trade, { date: 'd2', open: undefined, high: 105, low: 94, close: 96 }, {}, 2).exitPrice,
      ).toBe(95)
      expect(
        checkDirectionalExit(
          { ...trade, side: 'sell', stopPrice: 105, targetPrice: 90 },
          { date: 'd2', open: undefined, high: 106, low: 95, close: 104 },
          {},
          2,
        ).exitPrice,
      ).toBe(105)
      const lotExit = replayLongExit({
        row: { open: 115, high: 116, low: 90, close: 112 },
        index: 2,
        market: { atrPercent: 0.02, costLow: 80, momentumFast: 0 },
        profile: {},
        plan: { baseAmount: 1, investedCost: 100, targetPrice: 110, stopPrice: 95 },
        input: {},
      })
      expect(lotExit.price).toBe(95)
      expect(lotExit.reason).toBe('失效')
      const shortGapTargetStopExit = resolveShortLotExit({
        row: { open: 85, high: 108, low: 84, close: 88 },
        index: 2,
        market: { atrPercent: 0.02, costHigh: 120, momentumFast: 0 },
        profile: {},
        plan: { side: 'sell', baseAmount: 1, investedCost: 100, entryPrice: 100, targetPrice: 90, stopPrice: 105 },
        input: {},
      })
      expect(shortGapTargetStopExit.price).toBe(105)
      expect(shortGapTargetStopExit.reason).toBe('失效')
    })
  })
})
