import { describe, expect, it } from 'vitest'
import { optimizeConditionalLadderWeights } from '../strategy-planning/conditionalLadderOptimizer.js'
import { deriveSqrtPriceLadderRungs } from '../strategy-planning/makerLadderRules.js'

describe('optimizeConditionalLadderWeights (R4.1)', () => {
  it('computes OU barrier conditional weights, auto-zeros negative-e_j rungs, and normalizes positive rungs to 1', () => {
    const rungs = deriveSqrtPriceLadderRungs({ signalClose: 100, floorPrice: 91.5, side: 'buy' })
    // Deep rung at 91.5 is very close to stop=91 (poor R/R & toxic crowding), while upper rungs have strong positive OU drift toward anchor=110
    const res = optimizeConditionalLadderWeights({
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
      toxicThreshold: 0.0005,
    })

    expect(res.allBlocked).toBe(false)
    expect(res.fallbackMode).toBe('conditional-ladder')
    expect(res.weights.every((w) => w >= 0 && w <= 1)).toBe(true)
    expect(res.weights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 12)
    expect(res.rungMetrics[2].blocked).toBe(true)
    expect(res.rungMetrics[2].weight).toBe(0)
    expect(res.rungMetrics[2].netMarginalExpectation).toBeLessThanOrEqual(0)
  })

  it('blocks entire ladder when waterfall / extreme toxic flow makes every rung e_j <= 0', () => {
    const rungs = deriveSqrtPriceLadderRungs({ signalClose: 100, floorPrice: 94, side: 'buy' })
    const res = optimizeConditionalLadderWeights({
      side: 'buy',
      spotPrice: 100,
      rungs,
      targetPrice: 106,
      stopPrice: 92,
      anchorPrice: 92,
      kappaP: 0,
      muA: -0.015,
      sigmaAnnual: 0.45,
      barsPerYear: 365,
      fundingRate: 0.004,
      feeRate: 0.001,
      toxicThreshold: 0.0005,
    })

    expect(res.allBlocked).toBe(true)
    expect(res.fallbackMode).toBe('blocked')
    expect(res.weights).toEqual([0, 0, 0])
    expect(res.rungMetrics.every((m) => m.blocked && m.netMarginalExpectation <= 0)).toBe(true)
  })

  it('exhibits exact long/short mirror symmetry under reciprocal price & flipped funding sign', () => {
    const p0 = 100
    const buyRungs = deriveSqrtPriceLadderRungs({ signalClose: p0, floorPrice: 94, side: 'buy' })
    const sellRungs = deriveSqrtPriceLadderRungs({ signalClose: p0, ceilingPrice: (p0 * p0) / 94, side: 'sell' })

    const buyOpt = optimizeConditionalLadderWeights({
      side: 'buy',
      spotPrice: p0,
      rungs: buyRungs,
      targetPrice: 108,
      stopPrice: 91,
      anchorPrice: 108,
      kappaP: 0.06,
      muA: 0,
      sigmaAnnual: 0.4,
      barsPerYear: 365,
      fundingRate: 0.0015,
      feeRate: 0.001,
    })
    const sellOpt = optimizeConditionalLadderWeights({
      side: 'sell',
      spotPrice: p0,
      rungs: sellRungs,
      targetPrice: (p0 * p0) / 108,
      stopPrice: (p0 * p0) / 91,
      anchorPrice: (p0 * p0) / 108,
      kappaP: 0.06,
      muA: 0,
      sigmaAnnual: 0.4,
      barsPerYear: 365,
      fundingRate: -0.0015,
      feeRate: 0.001,
    })

    expect(buyOpt.allBlocked).toBe(false)
    expect(sellOpt.allBlocked).toBe(false)
    expect(buyOpt.kktResidual).toBeLessThan(1e-12)
    expect(sellOpt.kktResidual).toBeLessThan(1e-12)
    expect(sellOpt.weights[0]).toBeGreaterThan(0)
    for (let i = 0; i < 3; i += 1) {
      expect(Math.abs(sellOpt.rungMetrics[i].fillProb - buyOpt.rungMetrics[i].fillProb)).toBeLessThan(0.01)
      expect(Math.abs(sellOpt.weights[i] - buyOpt.weights[i])).toBeLessThan(0.01)
    }

    // Exact reciprocal rungs J(P_j) = P0^2 / P_j exhibit machine-precision (< 1e-13) mirror invariance
    const exactRecipSellRungs = buyRungs.map((r) => ({ ...r, limitPrice: (p0 * p0) / r.limitPrice }))
    const exactSellOpt = optimizeConditionalLadderWeights({
      side: 'sell',
      spotPrice: p0,
      rungs: exactRecipSellRungs,
      targetPrice: (p0 * p0) / 108,
      stopPrice: (p0 * p0) / 91,
      anchorPrice: (p0 * p0) / 108,
      kappaP: 0.06,
      muA: 0,
      sigmaAnnual: 0.4,
      barsPerYear: 365,
      fundingRate: -0.0015,
      feeRate: 0.001,
    })
    for (let i = 0; i < 3; i += 1) {
      expect(Math.abs(exactSellOpt.rungMetrics[i].fillProb - buyOpt.rungMetrics[i].fillProb)).toBeLessThan(1e-13)
      expect(Math.abs(exactSellOpt.weights[i] - buyOpt.weights[i])).toBeLessThan(1e-13)
    }
  })

  it('does not inflate deepest rung near stop in extreme-Peclet regimes when OU solver fails', () => {
    const rungs = deriveSqrtPriceLadderRungs({ signalClose: 100, floorPrice: 92, side: 'buy' })
    const res = optimizeConditionalLadderWeights({
      side: 'buy',
      spotPrice: 100,
      rungs,
      targetPrice: 110,
      stopPrice: 90,
      anchorPrice: 105,
      kappaP: 50,
      muA: 0.5,
      sigmaAnnual: 0.001,
      barsPerYear: 35040,
      feeRate: 0.001,
    })

    expect(res.rungMetrics[2].conditionalWinProb).toBeLessThan(res.rungMetrics[0].conditionalWinProb)
    expect(res.weights[2]).toBeLessThanOrEqual(res.weights[0])
    expect(res.allBlocked).toBe(true)
    expect(res.weights).toEqual([0, 0, 0])
  })
})
