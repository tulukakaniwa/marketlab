import { describe, expect, it } from 'vitest'
import {
  computeTailAwareWoodburyAdjustment,
  computeWoodburyMarginalAdjustment,
  estimateCausalFactorModel,
  solveTailAwareWoodburyPrecision,
} from '../formulas/core.js'

function createPrng(seed = 77) {
  let state = seed >>> 0
  return () => {
    state = (1664525 * state + 1013904223) >>> 0
    return (state + 0.5) / 4294967296
  }
}

function normalSample(rng) {
  const u1 = Math.max(1e-12, rng())
  const u2 = rng()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

function maxIdentityError(sigma, prec) {
  const n = sigma.length
  let maxErr = 0
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < n; j += 1) {
      let s = 0
      for (let k = 0; k < n; k += 1) s += sigma[i][k] * prec[k][j]
      const err = Math.abs(s - (i === j ? 1 : 0))
      if (err > maxErr) maxErr = err
    }
  }
  return maxErr
}

describe('solveTailAwareWoodburyPrecision (R5.3)', () => {
  it('preserves exact Woodbury inverse identity ||Sigma * Sigma^-1 - I||_inf < 1e-10, symmetry & SPD', () => {
    const rng = createPrng(101)
    const T = 80
    const mkt = Array.from({ length: T }, (_, t) => (t % 15 === 0 ? -0.045 : 0.004 * normalSample(rng)))
    const panel = [
      { symbol: 'BTC', returns: mkt.map((m) => m + 0.002 * normalSample(rng)) },
      { symbol: 'CLONE', returns: mkt.map((m) => (m < -0.02 ? 1.5 * m : 0.005 * normalSample(rng))) },
      { symbol: 'HEDGE', returns: mkt.map((m) => (m < -0.02 ? -0.4 * m : 0.004 * normalSample(rng))) },
      { symbol: 'TECH', returns: mkt.map((m) => 0.5 * m + 0.003 * normalSample(rng)) },
    ]

    const model = solveTailAwareWoodburyPrecision({
      returnsMatrix: panel,
      marketReturns: mkt,
      sigmaYzMarket: 0.01,
      tailThresholdSigma: 1.0,
    })

    expect(model).not.toBeNull()
    expect(model.status).toBe('ready')
    expect(model.crashFrameCount).toBeGreaterThanOrEqual(4)
    expect(model.tailFactorVarianceShare).toBeGreaterThan(0)

    const sigma = model.operator.materializeCovariance()
    const prec = model.operator.materializePrecision()
    expect(maxIdentityError(sigma, prec)).toBeLessThan(1e-10)

    for (let i = 0; i < sigma.length; i += 1) {
      for (let j = i + 1; j < sigma.length; j += 1) {
        expect(Math.abs(sigma[i][j] - sigma[j][i])).toBeLessThan(1e-12)
        expect(Math.abs(prec[i][j] - prec[j][i])).toBeLessThan(1e-12)
      }
    }
    expect(model.operator.quadraticForm([0.4, 0.3, -0.2, 0.5])).toBeGreaterThan(0)
  })

  it('detects crash-resonant low-normal-correlation clones and penalizes them more than baseline Woodbury', () => {
    const rng = createPrng(2026)
    const T = 90
    const mkt = Array.from({ length: T }, (_, t) => (t % 12 === 0 ? -0.05 : 0.005 * normalSample(rng)))
    // NORMAL: tracks market; CLONE: zero normal correlation, crashes 1.6x during stress; HEDGE: negative crash beta
    const panel = [
      { symbol: 'LEADER', returns: mkt.map((m) => m + 0.001 * normalSample(rng)) },
      { symbol: 'CLONE', returns: mkt.map((m) => (m < -0.025 ? 1.6 * m : 0.006 * normalSample(rng))) },
      { symbol: 'DIVERSIFIER', returns: mkt.map((m) => (m < -0.025 ? -0.3 * m : 0.005 * normalSample(rng))) },
    ]

    const base = estimateCausalFactorModel(panel, { lookback: T })
    const tail = solveTailAwareWoodburyPrecision({
      returnsMatrix: panel,
      marketReturns: mkt,
      sigmaYzMarket: 0.012,
      tailThresholdSigma: 1.0,
      lookback: T,
    })

    expect(tail.crashFrameCount).toBeGreaterThanOrEqual(6)
    expect(tail.tailBetaMap.CLONE).toBeGreaterThan(1.1)
    expect(tail.tailBetaMap.DIVERSIFIER).toBeLessThan(0.1)
    expect(tail.penaltyAppliedSymbols).toContain('CLONE')
    expect(tail.penaltyAppliedSymbols).not.toContain('DIVERSIFIER')

    const activeWeights = [0.25, 0, 0]
    const baseAdjClone = computeWoodburyMarginalAdjustment({
      candidateIndex: 1,
      activeWeights,
      baseScore: 1,
      factorModel: base,
    })
    const tailAdjClone = computeTailAwareWoodburyAdjustment({
      candidateIndex: 1,
      activeWeights,
      baseScore: 1,
      tailModel: tail,
      candidateSide: 'buy',
    })
    const tailAdjDiv = computeTailAwareWoodburyAdjustment({
      candidateIndex: 2,
      activeWeights,
      baseScore: 1,
      tailModel: tail,
      candidateSide: 'buy',
    })
    const tailAdjShortClone = computeTailAwareWoodburyAdjustment({
      candidateIndex: 1,
      activeWeights,
      baseScore: 1,
      tailModel: tail,
      candidateSide: 'sell',
    })

    expect(tailAdjClone.adjustedScore).toBeLessThan(baseAdjClone.adjustedScore)
    expect(tailAdjDiv.adjustedScore).toBeGreaterThan(tailAdjClone.adjustedScore)
    expect(tailAdjShortClone.adjustedScore).toBe(1)
  })

  it('degrades cleanly to baseline Woodbury when crashFrameCount === 0', () => {
    const rng = createPrng(99)
    const T = 40
    const mkt = Array.from({ length: T }, () => 0.002 * normalSample(rng))
    const panel = [
      { symbol: 'A', returns: mkt.map((m) => m + 0.001 * normalSample(rng)) },
      { symbol: 'B', returns: mkt.map((m) => 0.5 * m + 0.002 * normalSample(rng)) },
    ]
    const tail = solveTailAwareWoodburyPrecision({
      returnsMatrix: panel,
      marketReturns: mkt,
      sigmaYzMarket: 0.1,
      tailThresholdSigma: 2.0,
    })
    expect(tail.crashFrameCount).toBe(0)
    expect(tail.penaltyAppliedSymbols).toEqual([])
    expect(tail.tailFactorVarianceShare).toBe(0)
    expect(tail.operator.materializePrecision().every((r) => r.every(Number.isFinite))).toBe(true)
  })
})
