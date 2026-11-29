import { describe, expect, it } from 'vitest'
import {
  computeWoodburyMarginalAdjustment,
  estimateCausalFactorModel,
  getDeltaBandCurvature,
  getDeltaBandSlope,
  getDeltaBandValue,
  getDeltaBands,
  invertDeltaBand,
  solveWoodburyPrecision,
} from '../formulas/core.js'
import { buildCostPath, buildMarketStatePath } from '../market-data/cost.js'
import { analyzeIntradayMicrostructure } from '../market-data/intradayMicrostructure.js'
import { resolveBarsPerYear } from '../market-data/tdpy.js'
import { evaluateChartStrategy } from '../strategy-planning/chartStrategyEngine.js'
import { buildCausalSlotImpliedVolQuantiles } from '../strategy-planning/intradayStrategySignals.js'
import {
  computeConstantRiskWeight,
  deriveSqrtPriceLadderRungs,
  interpolateSqrtRungs,
} from '../strategy-planning/makerLadderExecution.js'
import { evaluatePortfolioRotation } from '../strategy-planning/portfolioRotationEngine.js'

function makeIntradayRows(count, { intervalMin = 15, basePrice = 3000, phase = 0, amp = 0.015 } = {}) {
  const startMs = Date.parse('2026-05-01T00:00:00.000Z')
  let prev = basePrice
  return Array.from({ length: count }, (_, i) => {
    const ts = startMs + i * intervalMin * 60_000
    const close = Number((basePrice * (1 + amp * Math.sin(i * 0.42 + phase))).toFixed(6))
    const open = prev
    prev = close
    return {
      date: new Date(ts).toISOString(),
      timestamp: ts,
      open,
      high: Number((Math.max(open, close) * 1.003).toFixed(6)),
      low: Number((Math.min(open, close) * 0.997).toFixed(6)),
      close,
      volume: 100 + ((i * 17) % 80),
    }
  })
}

function makeFactorReturnPanel(M, T) {
  const f1 = Array.from({ length: T }, (_, t) => 0.012 * Math.sin(t * 0.41) + 0.004 * Math.cos(t * 0.19))
  const f2 = Array.from({ length: T }, (_, t) => 0.008 * Math.cos(t * 0.67) - 0.003 * Math.sin(t * 0.29))
  return Array.from({ length: M }, (_, i) => ({
    symbol: `COIN${i}`,
    returns: Array.from(
      { length: T },
      (_, t) =>
        (0.5 + 0.8 * Math.sin(i * 0.37)) * f1[t] +
        0.4 * Math.cos(i * 0.53) * f2[t] +
        0.0025 * Math.sin((i + 1) * (t + 2) * 1.13),
    ),
  }))
}

describe('Lean-style mechanical algebraic invariants (M5a)', () => {
  it('1. Woodbury identity ||Sigma * Sigma^-1 - I||_inf < 1e-10, symmetry < 1e-12, SPD & Euler decomposition for M=60 > T=24', () => {
    const M = 60
    const T = 24
    const panel = makeFactorReturnPanel(M, T)
    const model = estimateCausalFactorModel(panel, { maxRank: 2, lookback: 60 })
    expect(model?.status).toBe('ready')
    expect(model.assetCount).toBe(M)
    expect(model.sampleCount).toBe(T)
    expect(model.rank).toBeGreaterThanOrEqual(1)
    expect(model.rank).toBeLessThanOrEqual(2)

    const op = model.operator
    const Sigma = op.materializeCovariance()
    const Precision = op.materializePrecision()
    let maxIdentityErr = 0
    let maxSymErr = 0
    for (let i = 0; i < M; i += 1) {
      expect(op.precisionDiag[i]).toBeCloseTo(Precision[i][i], 12)
      for (let j = 0; j < M; j += 1) {
        maxSymErr = Math.max(maxSymErr, Math.abs(Precision[i][j] - Precision[j][i]))
        let prod = 0
        for (let l = 0; l < M; l += 1) prod += Sigma[i][l] * Precision[l][j]
        maxIdentityErr = Math.max(maxIdentityErr, Math.abs(prod - (i === j ? 1 : 0)))
      }
    }
    expect(maxIdentityErr).toBeLessThan(1e-10)
    expect(maxSymErr).toBeLessThan(1e-12)

    for (let s = 1; s <= 4; s += 1) {
      const x = Array.from({ length: M }, (_, i) => Math.sin((i + 1) * s * 0.7))
      const px = op.applyPrecision(x)
      const qf = op.quadraticForm(x)
      const dotXpx = x.reduce((acc, xi, i) => acc + xi * px[i], 0)
      expect(qf).toBeGreaterThan(0)
      expect(Math.abs(qf - dotXpx) / Math.max(1, Math.abs(qf))).toBeLessThan(1e-12)
      expect(Math.max(...op.applyCovariance(px).map((v, i) => Math.abs(v - x[i])))).toBeLessThan(1e-10)
    }

    const w = Array.from({ length: M }, (_, i) => ((i % 5) + 1) / (M * 3))
    const marg = op.marginalVariance(w)
    const decomp = op.decomposeVariance(w)
    expect(Math.abs(w.reduce((acc, wi, i) => acc + wi * marg[i], 0) - decomp.totalVariance)).toBeLessThan(1e-12)
    expect(decomp.factorShare + decomp.idiosyncraticShare).toBeCloseTo(1, 12)

    const exactSmall = solveWoodburyPrecision({ B: [[0.5], [1.0]], F: [[0.04]], D: [1e-7, 2e-7] })
    const sSmall = exactSmall.materializeCovariance()
    const pSmall = exactSmall.materializePrecision()
    expect(Math.abs(sSmall[0][0] * pSmall[0][0] + sSmall[0][1] * pSmall[1][0] - 1)).toBeLessThan(1e-10)
    const diagOnly = solveWoodburyPrecision({ B: [[], []], F: [], D: [0.25, 0.5] })
    expect(diagOnly.rank).toBe(0)
    expect(diagOnly.applyPrecision([1, 2])).toEqual([4, 4])

    const sparsePanel = panel.slice(0, 6).map((a, idx) => ({
      symbol: a.symbol,
      returns: a.returns.map((v, t) => (idx >= 3 && t % 4 === 0 ? null : v)),
    }))
    expect(estimateCausalFactorModel(sparsePanel, { maxRank: 2 })?.status).toBe('ready')
  })

  it('1b. Woodbury marginal adjustment penalizes collinear duplicates and integrates cleanly in rotation', () => {
    const T = 50
    const leader = Array.from({ length: T }, (_, t) => 0.02 * Math.sin(t * 0.35))
    const orth = Array.from({ length: T }, (_, t) => 0.02 * Math.cos(t * 1.15))
    const model = estimateCausalFactorModel([leader, leader.map((x) => x * 0.99), orth], { maxRank: 1, leaderIndex: 0 })
    const adjDup = computeWoodburyMarginalAdjustment({
      candidateIndex: 1,
      activeWeights: [1, 0, 0],
      baseScore: 0.01,
      factorModel: model,
    })
    const adjOrth = computeWoodburyMarginalAdjustment({
      candidateIndex: 2,
      activeWeights: [1, 0, 0],
      baseScore: 0.01,
      factorModel: model,
    })
    expect(adjDup.overlapCorrelation).toBeGreaterThan(0.9)
    expect(adjOrth.adjustedScore).toBeGreaterThan(adjDup.adjustedScore)

    const rot = evaluatePortfolioRotation({
      universe: [
        {
          symbol: 'BTCUSDT',
          interval: '1h',
          barsPerYear: 8760,
          rows: makeIntradayRows(90, { intervalMin: 60, basePrice: 100, phase: 0 }),
        },
        {
          symbol: 'ETHUSDT',
          interval: '1h',
          barsPerYear: 8760,
          rows: makeIntradayRows(90, { intervalMin: 60, basePrice: 200, phase: 0.02 }),
        },
        {
          symbol: 'SOLUSDT',
          interval: '1h',
          barsPerYear: 8760,
          rows: makeIntradayRows(90, { intervalMin: 60, basePrice: 150, phase: 2.1 }),
        },
      ],
      maxSlots: 2,
      useWoodburyFactorRisk: true,
    })
    expect(rot.status).toBe('ready')
    expect(rot.woodburyDiagnostics?.enabled).toBe(true)
    expect(rot.woodburyDiagnostics?.status).toBe('ready')
    expect(rot.woodburyDiagnostics?.effectiveDiversificationRatio).toBeGreaterThanOrEqual(1 - 1e-12)
  })

  it('2. Coordinate bijection closure invertDeltaBand(getDeltaBands) < 1e-10 & calendar-time scaling invariance', () => {
    for (const interval of ['1m', '5m', '15m', '1h', '4h', '1d']) {
      const { barsPerYear } = resolveBarsPerYear({ sample: { symbol: 'BTCUSDT', market: '加密' }, interval })
      for (const deltaSlope of [0.1, 0.35, 0.5, 0.85]) {
        const bands = getDeltaBands({ entryPrice: 2400, horizonBars: 12, iv: 0.65, deltaSlope, z: 1.08, barsPerYear })
        const inv = invertDeltaBand({
          lowerPrice: bands.long.low,
          upperPrice: bands.long.high,
          entryPrice: 2400,
          horizonBars: 12,
          z: 1.08,
          barsPerYear,
        })
        expect(inv.status).toBe('ok')
        expect(Math.abs(inv.impliedVol - 0.65)).toBeLessThan(1e-10)
        expect(Math.abs(inv.impliedDeltaSlope - deltaSlope)).toBeLessThan(1e-10)
        expect(Math.abs(inv.impliedAnchor - bands.long.cost)).toBeLessThan(1e-10)
        const rebuilt = getDeltaBands({
          entryPrice: 2400,
          horizonBars: 12,
          iv: inv.impliedVol,
          deltaSlope: inv.impliedDeltaSlope,
          z: 1.08,
          barsPerYear,
        })
        expect(Math.abs(rebuilt.long.low - bands.long.low)).toBeLessThan(1e-10)
        expect(Math.abs(rebuilt.long.high - bands.long.high)).toBeLessThan(1e-10)
      }
    }

    for (const [sample, tdpy] of [
      [{ symbol: 'NVDA', market: '美股' }, 252],
      [{ symbol: '300750', market: 'A股' }, 242],
    ]) {
      const { barsPerYear } = resolveBarsPerYear({ sample, interval: '1d' })
      expect(barsPerYear).toBe(tdpy)
      const bands = getDeltaBands({ entryPrice: 120, horizonBars: 10, iv: 0.45, deltaSlope: 0.4, barsPerYear })
      const inv = invertDeltaBand({
        lowerPrice: bands.long.low,
        upperPrice: bands.long.high,
        entryPrice: 120,
        horizonBars: 10,
        barsPerYear,
      })
      expect(Math.abs(inv.impliedVol - 0.45)).toBeLessThan(1e-10)
    }

    const ref = getDeltaBands({ entryPrice: 1000, horizonBars: 1, iv: 0.55, deltaSlope: 0.3, barsPerYear: 365 }).long
    for (const [interval, horizonBars] of [
      ['1m', 1440],
      ['5m', 288],
      ['15m', 96],
      ['1h', 24],
      ['4h', 6],
    ]) {
      const { barsPerYear } = resolveBarsPerYear({ sample: { symbol: 'BTCUSDT', market: '加密' }, interval })
      const scaled = getDeltaBands({ entryPrice: 1000, horizonBars, iv: 0.55, deltaSlope: 0.3, barsPerYear }).long
      expect(Math.abs(scaled.low - ref.low)).toBeLessThan(1e-10)
      expect(Math.abs(scaled.cost - ref.cost)).toBeLessThan(1e-10)
      expect(Math.abs(scaled.high - ref.high)).toBeLessThan(1e-10)
    }
  })

  it("3. sqrt(P) equal-curvature, strict negative convexity V''(P) < 0 & constant risk-budget sizing", () => {
    const [cost, ratio] = [2000, 1.15]
    const [pLow, pHigh] = [cost / ratio, cost * ratio]
    for (let k = 1; k <= 9; k += 1) {
      const p = pLow + ((pHigh - pLow) * k) / 10
      const [h2, h1] = [p * 2e-4, p * 1e-6]
      const vpp = getDeltaBandCurvature({ price: p, cost, ratio })
      expect(vpp).toBeLessThan(0)
      const fd2 =
        (getDeltaBandValue({ price: p + h2, cost, ratio }) -
          2 * getDeltaBandValue({ price: p, cost, ratio }) +
          getDeltaBandValue({ price: p - h2, cost, ratio })) /
        (h2 * h2)
      const fd1 =
        (getDeltaBandSlope({ price: p + h1, cost, ratio }) - getDeltaBandSlope({ price: p - h1, cost, ratio })) /
        (2 * h1)
      expect(Math.abs((fd2 - vpp) / vpp)).toBeLessThan(1e-6)
      expect(Math.abs((fd1 - vpp) / vpp)).toBeLessThan(1e-9)
    }
    expect(getDeltaBandCurvature({ price: pLow * 0.99, cost, ratio })).toBe(0)
    expect(getDeltaBandCurvature({ price: pHigh * 1.01, cost, ratio })).toBe(0)

    const rungs = deriveSqrtPriceLadderRungs({ signalClose: 100, floorPrice: 81, side: 'buy' })
    const [s0, s1, s2] = rungs.map((r) => Math.sqrt(r.limitPrice))
    expect(Math.abs(s0 - s1 - (s1 - s2))).toBeLessThan(1e-12)
    expect(rungs.reduce((sum, r) => sum + r.weight, 0)).toBeCloseTo(1, 12)
    expect(interpolateSqrtRungs({ startPrice: 100, endPrice: 81 }).map((r) => r.limitPrice)).toEqual([100, 90.25, 81])
    expect(
      computeConstantRiskWeight({ riskBudget: 0.04, entryPrice: 100, stopPrice: 92 }) * ((100 - 92) / 100),
    ).toBeCloseTo(0.04, 12)
  })

  it('4. Strict prefix causality invariance under adversarial future price/volume spikes', () => {
    const T = 80
    const base = makeIntradayRows(T + 40, { intervalMin: 15, basePrice: 3000, amp: 0.018 })
    const prefix = base.slice(0, T)
    const shocked = base.map((r, i) =>
      i < T
        ? r
        : {
            ...r,
            open: r.open * 2.5,
            high: r.high * 3,
            low: r.low * 0.4,
            close: r.close * 2.7,
            volume: r.volume * 100,
          },
    )

    const [cPrefix, cShock] = [buildCostPath(prefix, null, 35040), buildCostPath(shocked, null, 35040)]
    const [sPrefix, sShock] = [buildMarketStatePath(prefix, 35040), buildMarketStatePath(shocked, 35040)]
    const mPrefix = analyzeIntradayMicrostructure(prefix, {
      interval: '15m',
      barsPerYear: 35040,
      marketStates: sPrefix,
    })
    const mShock = analyzeIntradayMicrostructure(shocked, { interval: '15m', barsPerYear: 35040, marketStates: sShock })
    const qPrefix = buildCausalSlotImpliedVolQuantiles(prefix, sPrefix, mPrefix.path, 35040)
    const qShock = buildCausalSlotImpliedVolQuantiles(shocked, sShock, mShock.path, 35040)
    for (let i = 0; i < T; i += 1) {
      expect(cShock[i].anchor).toBe(cPrefix[i].anchor)
      expect(sShock[i].costLow).toBe(sPrefix[i].costLow)
      expect(mShock.path[i].slotVolumeRatio).toBe(mPrefix.path[i].slotVolumeRatio)
      expect(mShock.path[i].utc24hVwap).toBe(mPrefix.path[i].utc24hVwap)
      expect(qShock[i]).toBe(qPrefix[i])
    }

    const toLog = (arr) => arr.map((r, i) => (i === 0 ? null : Math.log(r.close / arr[i - 1].close)))
    const [rBase, rShock] = [toLog(prefix), toLog(shocked)]
    const fmPrefix = estimateCausalFactorModel([rBase, rBase.map((x) => (x === null ? null : x * 0.8 + 0.001))], {
      endIndex: T - 1,
    })
    const fmShock = estimateCausalFactorModel([rShock, rShock.map((x) => (x === null ? null : x * 0.8 + 0.001))], {
      endIndex: T - 1,
    })
    expect(fmShock.B).toEqual(fmPrefix.B)
    expect(fmShock.D).toEqual(fmPrefix.D)

    for (const strategyId of ['intraday-pin-sniper', 'session-squeeze-breakout', 'intraday-lp-hybrid']) {
      const pStrat = evaluateChartStrategy({ strategyId, rows: prefix, interval: '15m', barsPerYear: 35040 })
      const fStrat = evaluateChartStrategy({ strategyId, rows: shocked, interval: '15m', barsPerYear: 35040 })
      for (let i = 0; i < T; i += 1)
        expect(fStrat.strategyPath[i].strategyEquity).toBeCloseTo(pStrat.strategyPath[i].strategyEquity, 12)
    }

    const ethPrefix = makeIntradayRows(T, { intervalMin: 15, basePrice: 2000, phase: 1.2 })
    const ethShock = makeIntradayRows(T + 40, { intervalMin: 15, basePrice: 2000, phase: 1.2 })
    const rotPrefix = evaluatePortfolioRotation({
      universe: [
        { symbol: 'BTCUSDT', interval: '15m', barsPerYear: 35040, rows: prefix },
        { symbol: 'ETHUSDT', interval: '15m', barsPerYear: 35040, rows: ethPrefix },
      ],
      maxSlots: 2,
      useWoodburyFactorRisk: true,
    })
    const rotShock = evaluatePortfolioRotation({
      universe: [
        { symbol: 'BTCUSDT', interval: '15m', barsPerYear: 35040, rows: shocked },
        { symbol: 'ETHUSDT', interval: '15m', barsPerYear: 35040, rows: ethShock },
      ],
      maxSlots: 2,
      useWoodburyFactorRisk: true,
    })
    for (let i = 0; i < T; i += 1)
      expect(rotShock.equityCurve[i].equity).toBeCloseTo(rotPrefix.equityCurve[i].equity, 12)
  })

  it('5. Woodbury leaderIndex asymmetric missingness, T=5 M=60, zero-return rank=0 & mixed-sign weights', () => {
    const M = 60
    const T = 5
    const extremeSmallSample = estimateCausalFactorModel(makeFactorReturnPanel(M, T), { maxRank: 2, minSamples: 5 })
    expect(extremeSmallSample?.status).toBe('ready')
    const exSig = extremeSmallSample.operator.materializeCovariance()
    const exPre = extremeSmallSample.operator.materializePrecision()
    let exErr = 0
    for (let i = 0; i < M; i += 1) {
      for (let j = 0; j < M; j += 1) {
        let prod = 0
        for (let l = 0; l < M; l += 1) prod += exSig[i][l] * exPre[l][j]
        exErr = Math.max(exErr, Math.abs(prod - (i === j ? 1 : 0)))
      }
    }
    expect(exErr).toBeLessThan(1e-10)

    const asymPanel = makeFactorReturnPanel(10, 32).map((item, idx) => ({
      symbol: item.symbol,
      returns: item.returns.map((v, t) => {
        if (idx === 0 && (t === 3 || t === 11 || t === 21)) return null
        if (idx % 2 === 1 && t % 5 === 0) return Number.NaN
        if (idx === 4 && t > 2 && t < 10) return undefined
        return v
      }),
    }))
    const asym = estimateCausalFactorModel(asymPanel, { maxRank: 2, leaderIndex: 0, lookback: 32 })
    expect(asym?.status).toBe('ready')
    expect(asym.rank).toBe(2)
    const aSig = asym.operator.materializeCovariance()
    const aPre = asym.operator.materializePrecision()
    let maxIdErr = 0
    let maxSymErr = 0
    for (let i = 0; i < 10; i += 1) {
      for (let j = 0; j < 10; j += 1) {
        maxSymErr = Math.max(maxSymErr, Math.abs(aPre[i][j] - aPre[j][i]))
        let prod = 0
        for (let l = 0; l < 10; l += 1) prod += aSig[i][l] * aPre[l][j]
        maxIdErr = Math.max(maxIdErr, Math.abs(prod - (i === j ? 1 : 0)))
      }
    }
    expect(maxIdErr).toBeLessThan(1e-10)
    expect(maxSymErr).toBeLessThan(1e-12)
    expect(asym.operator.quadraticForm([1, -0.5, 0.25, 0, -1, 0.3, 0.1, -0.2, 0.4, -0.8])).toBeGreaterThan(0)

    const zeroModel = estimateCausalFactorModel(
      Array.from({ length: 4 }, (_, i) => ({ symbol: `Z${i}`, returns: new Array(20).fill(0) })),
      { maxRank: 2 },
    )
    expect(zeroModel?.status).toBe('ready')
    expect(zeroModel.rank).toBe(0)

    const mixedAdj = computeWoodburyMarginalAdjustment({
      candidateIndex: 2,
      activeWeights: [0.6, -0.5, 0, 0.2, -0.1, 0, 0, 0, 0, 0],
      baseScore: 0.025,
      factorModel: asym,
    })
    expect(Number.isFinite(mixedAdj.adjustedScore)).toBe(true)
    expect(mixedAdj.overlapCorrelation).toBeGreaterThanOrEqual(-1)
    expect(mixedAdj.overlapCorrelation).toBeLessThanOrEqual(1)
    expect(mixedAdj.penaltyMultiplier).toBeGreaterThanOrEqual(0.1)
    expect(mixedAdj.penaltyMultiplier).toBeLessThanOrEqual(1)
  })
})
