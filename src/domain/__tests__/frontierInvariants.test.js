import { describe, expect, it } from 'vitest'
import {
  frictionAdjustedCurvatureBleed,
  fundingCrowdingLadderSkew,
  getDeltaBandCurvatureBleed,
  impulseRebalanceBuffer,
} from '../formulas/core.js'
import { evaluateIntradayLpState } from '../strategy-planning/intradayLpHybridEngine.js'
import {
  deriveSqrtPriceLadderRungs,
  evaluateSqrtMakerLadder,
  resolveMakerLadderEntry,
} from '../strategy-planning/makerLadderExecution.js'

describe('Frontier 2025-2026 microstructure & IEEE-754 invariants (M5a)', () => {
  it('5. Frontier 2025-2026 identities, monotonicity & default-safe wiring', () => {
    const raw = 0.0004
    const f0 = frictionAdjustedCurvatureBleed({ curvatureBleed: raw, sigmaBar: 0.005, arbFriction: 0 })
    expect(f0.effectiveBleed).toBe(raw)
    expect(f0.attenuationFactor).toBe(1)
    const fLow = frictionAdjustedCurvatureBleed({ curvatureBleed: raw, sigmaBar: 0.005, arbFriction: 0.0005 })
    const fHigh = frictionAdjustedCurvatureBleed({ curvatureBleed: raw, sigmaBar: 0.005, arbFriction: 0.002 })
    expect(fHigh.effectiveBleed).toBeLessThan(fLow.effectiveBleed)
    expect(fLow.effectiveBleed).toBeLessThan(raw)
    expect(fHigh.effectiveBleed).toBeGreaterThan(0)

    const bleedWired = getDeltaBandCurvatureBleed({
      price: 3000,
      cost: 3000,
      ratio: 1.08,
      barVol: 0.005,
      arbFriction: 0.0005,
      rebalanceCost: 0.0004,
    })
    expect(bleedWired.effectiveBleedPerBar).toBeLessThan(bleedWired.bleedPerBar)
    expect(bleedWired.hysteresisBuffer).toBeGreaterThan(0)

    expect(
      impulseRebalanceBuffer({ price: 3000, curvature: -1e-4, referenceValue: 3000, rebalanceCost: 0 })
        .hysteresisBuffer,
    ).toBe(0)
    const imp1 = impulseRebalanceBuffer({ price: 3000, curvature: -1e-4, referenceValue: 3000, rebalanceCost: 0.0001 })
    const imp8 = impulseRebalanceBuffer({ price: 3000, curvature: -1e-4, referenceValue: 3000, rebalanceCost: 0.0008 })
    expect(imp8.hysteresisBuffer / imp1.hysteresisBuffer).toBeCloseTo(2, 12)
    expect(
      impulseRebalanceBuffer({ price: 3000, curvature: -8e-4, referenceValue: 3000, rebalanceCost: 0.0001 })
        .hysteresisBuffer / imp1.hysteresisBuffer,
    ).toBeCloseTo(0.5, 12)
    expect(
      Math.abs(
        impulseRebalanceBuffer({ price: 6000, curvature: -5e-5, referenceValue: 6000, rebalanceCost: 0.0001 })
          .hysteresisBuffer - imp1.hysteresisBuffer,
      ),
    ).toBeLessThan(1e-12)

    const baseRungs = deriveSqrtPriceLadderRungs({ signalClose: 100, floorPrice: 94, side: 'buy' })
    const unskewed = fundingCrowdingLadderSkew({ markPrice: 100, stopPrice: 90, rungs: baseRungs, fundingCrowding: 0 })
    expect(unskewed.skewFraction).toBe(0)
    expect(unskewed.rungs.map((r) => r.limitPrice)).toEqual(baseRungs.map((r) => r.limitPrice))
    const exactRungs = [
      { level: 1, limitPrice: 100, weight: 0.25 },
      { level: 2, limitPrice: 98, weight: 0.35 },
      { level: 3, limitPrice: 96, weight: 0.4 },
    ]
    const noUlpDrift = fundingCrowdingLadderSkew({
      markPrice: 100,
      stopPrice: 90,
      rungs: exactRungs,
      fundingCrowding: -0.01,
    })
    noUlpDrift.rungs.forEach((r, idx) => expect(r.limitPrice).toBe(exactRungs[idx].limitPrice))

    let prevWeighted = Infinity
    for (const fMem of [1e-5, 2e-4, 1e-3, 5e-3]) {
      const sk = fundingCrowdingLadderSkew({ markPrice: 100, stopPrice: 90, rungs: baseRungs, fundingCrowding: fMem })
      const [r1, r2, r3] = sk.rungs
      expect(r3.limitPrice).toBeGreaterThan(90)
      expect(r2.limitPrice).toBeGreaterThan(r3.limitPrice)
      expect(r1.limitPrice).toBeGreaterThan(r2.limitPrice)
      expect(r1.limitPrice).toBeLessThan(100)
      expect(
        Math.abs(
          Math.sqrt(r1.limitPrice) - Math.sqrt(r2.limitPrice) - (Math.sqrt(r2.limitPrice) - Math.sqrt(r3.limitPrice)),
        ),
      ).toBeLessThan(1e-12)
      const wAvg = sk.rungs.reduce((s, r) => s + r.limitPrice * r.weight, 0)
      expect(wAvg).toBeLessThan(prevWeighted)
      prevWeighted = wAvg
    }
    expect(
      fundingCrowdingLadderSkew({ markPrice: 100, stopPrice: 90, rungs: baseRungs, fundingCrowding: 10 }).skewFraction,
    ).toBeCloseTo(0.5, 12)

    const lDef = evaluateSqrtMakerLadder({ signalClose: 100, floorPrice: 94, stopPrice: 91, targetPrice: 108 })
    const lSkew = evaluateSqrtMakerLadder({
      signalClose: 100,
      floorPrice: 94,
      stopPrice: 91,
      targetPrice: 108,
      fundingCrowding: 0.002,
    })
    expect(lSkew.fundingCrowdingSkewFraction).toBeGreaterThan(0)
    expect(lSkew.weightedLimitEntry).toBeLessThan(lDef.weightedLimitEntry)

    const lpBase = {
      markPrice: 3000,
      utc24hVwap: 3000,
      funding8hVwap: 3000,
      deltaLow: 2920,
      deltaHigh: 3080,
      feeCarryPerBar: 0.0003,
      fundingCarryPerBar: 0.00005,
      curvatureBleedPerBar: 0.0002,
    }
    expect(evaluateIntradayLpState(lpBase).carryToBleedRatio).toBeCloseTo(1.75, 8)
    const lpFric = evaluateIntradayLpState({ ...lpBase, barVol: 0.005, arbFriction: 0.002, rebalanceCost: 0.0005 })
    expect(lpFric.curvatureBleedPerBar).toBeLessThan(lpFric.rawCurvatureBleedPerBar)
    expect(lpFric.hysteresisBuffer).toBeGreaterThan(0)

    const [cLow, cHigh, cMark] = [2880, 3120, 3000]
    const opsBleed = getDeltaBandCurvatureBleed({
      price: cMark,
      cost: Math.sqrt(cLow * cHigh),
      ratio: Math.sqrt(cHigh / cLow),
      barVol: 0.004,
      rebalanceCost: 0.001,
    })
    const lpLiq1 = evaluateIntradayLpState({
      markPrice: cMark,
      utc24hVwap: cMark,
      funding8hVwap: cMark,
      deltaLow: cLow,
      deltaHigh: cHigh,
      barVol: 0.004,
      rebalanceCost: 0.001,
      liquidity: 1,
    })
    const lpLiq1000 = evaluateIntradayLpState({
      markPrice: cMark,
      utc24hVwap: cMark,
      funding8hVwap: cMark,
      deltaLow: cLow,
      deltaHigh: cHigh,
      barVol: 0.004,
      rebalanceCost: 0.001,
      liquidity: 1000,
    })
    expect(Math.abs(lpLiq1.gammaNorm - opsBleed.gammaNorm)).toBeLessThan(1e-12)
    expect(Math.abs(lpLiq1000.gammaNorm - lpLiq1.gammaNorm)).toBeLessThan(1e-12)
    expect(Math.abs(lpLiq1.hysteresisBuffer - opsBleed.hysteresisBuffer)).toBeLessThan(1e-12)
    expect(Math.abs(lpLiq1000.hysteresisBuffer - lpLiq1.hysteresisBuffer)).toBeLessThan(1e-12)
  })

  it('5b. IEEE-754 ULP & expm1 invariance across sqrt(p)^2>p prices and ultra-small F_mem', () => {
    for (const p of [0.0001234567, 0.0045, 0.15, 2450.5, 95432.8]) {
      const stop = p * 0.9
      const rungs = deriveSqrtPriceLadderRungs({ signalClose: p, floorPrice: p * 0.94, side: 'buy' })
      expect(rungs[0].limitPrice).toBeLessThanOrEqual(p)
      expect(Object.is(rungs[0].limitPrice, p)).toBe(true)

      const ladder = evaluateSqrtMakerLadder({
        signalClose: p,
        floorPrice: p * 0.94,
        stopPrice: stop,
        targetPrice: p * 1.1,
        fundingCrowding: 0.002,
      })
      expect(ladder.fundingCrowdingSkewFraction).toBeGreaterThan(0)
      const [lr1, lr2, lr3] = ladder.rungs
      expect(stop).toBeLessThan(lr3.limitPrice)
      expect(lr3.limitPrice).toBeLessThan(lr2.limitPrice)
      expect(lr2.limitPrice).toBeLessThan(lr1.limitPrice)
      expect(lr1.limitPrice).toBeLessThan(p)

      const direct = fundingCrowdingLadderSkew({ markPrice: p, stopPrice: stop, rungs, fundingCrowding: 0.002 })
      expect(direct).not.toBeNull()
      expect(direct.skewFraction).toBeGreaterThan(0)
      const [dr1, dr2, dr3] = direct.rungs
      expect(stop).toBeLessThan(dr3.limitPrice)
      expect(dr3.limitPrice).toBeLessThan(dr2.limitPrice)
      expect(dr2.limitPrice).toBeLessThan(dr1.limitPrice)
      expect(dr1.limitPrice).toBeLessThan(p)

      const entry = resolveMakerLadderEntry({
        signal: {
          side: 'buy',
          leg: 'intraday-pin-sniper',
          legLabel: 'x',
          signalClose: p,
          stopPrice: stop,
          floorPrice: p * 0.94,
          targetPrice: p * 1.1,
          fundingCrowding: 0.002,
        },
        row: { date: '2026-11-24T18:15:00.000Z', open: p * 0.999, high: p * 1.001, low: p * 0.95, close: p * 0.99 },
        index: 10,
        feeRate: 0.001,
      })
      expect(entry).not.toBeNull()
      expect(entry.fundingCrowdingSkewFraction).toBeGreaterThan(0)

      for (const fMem of [1e-20, 1e-19]) {
        const tiny = fundingCrowdingLadderSkew({ markPrice: p, stopPrice: stop, rungs, fundingCrowding: fMem })
        expect(tiny).not.toBeNull()
        expect(tiny.skewFraction).toBeGreaterThan(0)
        const [tr1, tr2, tr3] = tiny.rungs
        expect(stop).toBeLessThan(tr3.limitPrice)
        expect(tr3.limitPrice).toBeLessThan(tr2.limitPrice)
        expect(tr2.limitPrice).toBeLessThan(tr1.limitPrice)
        expect(tr1.limitPrice).toBeLessThan(p)
      }
    }
  })

  it('5c. Caps hysteresis convergence inflation on zero/tiny curvature & handles ultra-narrow/non-finite skew', () => {
    const outOfRangeZeroCurv = evaluateIntradayLpState({
      markPrice: 2800,
      utc24hVwap: 3000,
      funding8hVwap: 3400,
      deltaLow: 2920,
      deltaHigh: 3080,
      barVol: 0.005,
      rebalanceCost: 0.001,
      currentlyInLp: true,
    })
    expect(outOfRangeZeroCurv.hysteresisBuffer).toBeGreaterThan(1)
    expect(outOfRangeZeroCurv.anchorsConverged).toBe(false)

    const wideBandSmallCurv = evaluateIntradayLpState({
      markPrice: 3000,
      utc24hVwap: 3000,
      funding8hVwap: 3150,
      deltaLow: 1000,
      deltaHigh: 9000,
      barVol: 0.005,
      rebalanceCost: 0.002,
      currentlyInLp: true,
    })
    expect(wideBandSmallCurv.anchorsConverged).toBe(false)

    const mark = 100
    const floor = mark * 0.997
    const stop = floor * 0.9999
    const narrowRungs = deriveSqrtPriceLadderRungs({ signalClose: mark, floorPrice: floor, side: 'buy' })
    const extremeSkew = fundingCrowdingLadderSkew({
      markPrice: mark,
      stopPrice: stop,
      rungs: narrowRungs,
      fundingCrowding: 10,
    })
    expect(extremeSkew).not.toBeNull()
    expect(extremeSkew.skewFraction).toBeCloseTo(0.5, 12)
    expect(stop).toBeLessThan(extremeSkew.rungs[2].limitPrice)
    expect(extremeSkew.rungs[2].limitPrice).toBeLessThan(extremeSkew.rungs[1].limitPrice)
    expect(extremeSkew.rungs[1].limitPrice).toBeLessThan(extremeSkew.rungs[0].limitPrice)
    expect(extremeSkew.rungs[0].limitPrice).toBeLessThan(mark)

    expect(
      fundingCrowdingLadderSkew({ markPrice: mark, stopPrice: stop, rungs: narrowRungs, fundingCrowding: NaN }),
    ).toBeNull()
    expect(
      fundingCrowdingLadderSkew({ markPrice: mark, stopPrice: stop, rungs: narrowRungs, fundingCrowding: Infinity }),
    ).toBeNull()
  })
})
