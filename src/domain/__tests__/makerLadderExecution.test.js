import { describe, expect, it } from 'vitest'
import {
  FEE_BARRIER_MULTIPLIER,
  MAKER_FEE_DISCOUNT_FACTOR,
  MIN_REWARD_RISK_RATIO,
  clampStopPrice,
  computeConstantRiskWeight,
  evaluateFeeBarrier,
  evaluateSqrtMakerLadder,
  interpolateSqrtRungs,
  resolveMakerLadderEntry,
} from '../strategy-planning/makerLadderExecution.js'
import { evaluateOrderLadderDiagnostics } from '../strategy-planning/orderLadderDiagnostics.js'
import { buildDecisionGraph } from '../strategy-planning/orderPlan.js'
import { buildEntryTiming } from '../strategy-planning/orderPlanTiming.js'

const CAUSAL_STATE = {
  status: 'ready',
  markPrice: 100,
  equilibrium: { logPrice: Math.log(100) },
  dynamics: {
    components: [{ weight: 1, driftPerSession: 0, reversionRate: 0.15, variancePerSession: 0.0008 }],
    transitionMatrix: [[1]],
  },
}

describe('R3.3 fee barrier, sqrt(P) Maker ladder & constant risk sizing', () => {
  it('enforces >= 6 * roundtripFeeRate gross space and >= 1.6 reward/risk ratio', () => {
    expect(FEE_BARRIER_MULTIPLIER).toBe(6)
    expect(MIN_REWARD_RISK_RATIO).toBe(1.6)

    // Gross space 0.4% < 6 * 0.1% = 0.6% -> fail
    const failFee = evaluateFeeBarrier({
      expectedEntryPrice: 100,
      targetPrice: 100.4,
      stopPrice: 99.8,
      side: 'buy',
      roundtripFeeRate: 0.001,
    })
    expect(failFee.feeBarrierPassed).toBe(false)
    expect(failFee.passed).toBe(false)

    // R/R = 1.5 < 1.6 -> fail
    const failRr = evaluateFeeBarrier({
      expectedEntryPrice: 100,
      targetPrice: 103,
      stopPrice: 98,
      side: 'buy',
      roundtripFeeRate: 0.001,
    })
    expect(failRr.feeBarrierPassed).toBe(true)
    expect(failRr.rewardRiskPassed).toBe(false)
    expect(failRr.passed).toBe(false)

    // Gross space 4% >= 0.6%, R/R = 2.0 >= 1.6 -> pass
    const pass = evaluateFeeBarrier({
      expectedEntryPrice: 100,
      targetPrice: 104,
      stopPrice: 98,
      side: 'buy',
      roundtripFeeRate: 0.001,
    })
    expect(pass.passed).toBe(true)
    expect(pass.rewardRiskRatio).toBeCloseTo(2, 12)

    // Challenge 4 regression: exact IEEE-754 decimal boundary 100 -> 100.6 (6*0.001) & 100 -> 101.6 (R/R=1.6)
    const exactFeeBoundary = evaluateFeeBarrier({
      expectedEntryPrice: 100,
      targetPrice: 100.6,
      stopPrice: 99.8,
      side: 'buy',
      roundtripFeeRate: 0.001,
    })
    expect(exactFeeBoundary.feeBarrierPassed).toBe(true)
    expect(exactFeeBoundary.passed).toBe(true)

    const exactRrBoundary = evaluateFeeBarrier({
      expectedEntryPrice: 100,
      targetPrice: 101.6,
      stopPrice: 99,
      side: 'buy',
      roundtripFeeRate: 0.001,
    })
    expect(exactRrBoundary.rewardRiskPassed).toBe(true)
    expect(exactRrBoundary.passed).toBe(true)
  })

  it('enforces directional Math.max / Math.min stop clamps and constant risk-budget scaling', () => {
    // Long stop must not go wider than maxRiskDistance (uses Math.max)
    expect(clampStopPrice({ side: 'buy', entryPrice: 100, candidateStop: 80, maxRiskDistance: 0.08 })).toBeCloseTo(
      92,
      12,
    )
    expect(clampStopPrice({ side: 'buy', entryPrice: 100, candidateStop: 95, maxRiskDistance: 0.08 })).toBeCloseTo(
      95,
      12,
    )

    // Short stop must not go wider than maxRiskDistance (uses Math.min)
    expect(clampStopPrice({ side: 'sell', entryPrice: 100, candidateStop: 125, maxRiskDistance: 0.08 })).toBeCloseTo(
      108,
      12,
    )
    expect(clampStopPrice({ side: 'sell', entryPrice: 100, candidateStop: 104, maxRiskDistance: 0.08 })).toBeCloseTo(
      104,
      12,
    )

    // Constant risk budget: w = min(1, RiskBudget / StopDistance)
    const wLowVol = computeConstantRiskWeight({ riskBudget: 0.04, entryPrice: 100, stopPrice: 96 }) // stopDist = 0.04 -> 1
    const wHighVol = computeConstantRiskWeight({ riskBudget: 0.04, entryPrice: 100, stopPrice: 92 }) // stopDist = 0.08 -> 0.5
    expect(wLowVol).toBeCloseTo(1, 12)
    expect(wHighVol).toBeCloseTo(0.5, 12)
  })

  it('evaluates sqrt(P) conditional Maker ladder with OU barrier passage and blocks failing R/R in resolveMakerLadderEntry', () => {
    const evalResult = evaluateSqrtMakerLadder({
      signalClose: 100,
      floorPrice: 94,
      atr: 0.025,
      side: 'buy',
      targetPrice: 108,
      stopPrice: 91,
      roundtripFeeRate: 0.001,
      riskBudget: 0.04,
      causalState: CAUSAL_STATE,
      horizonSessions: 16,
    })

    expect(evalResult.status).toBe('ready')
    expect(evalResult.rungs).toHaveLength(3)
    expect(evalResult.rungs.every((r) => r.weight >= 0 && r.weight <= 1)).toBe(true)
    expect(evalResult.rungs.reduce((s, r) => s + r.weight, 0)).toBeCloseTo(1, 12)
    expect(evalResult.makerFeeRate).toBeCloseTo(0.001 * MAKER_FEE_DISCOUNT_FACTOR, 12)
    expect(evalResult.passed).toBe(true)
    for (const rung of evalResult.rungs) {
      expect(rung.fillBeforeTargetProb + rung.targetBeforeFillProb + rung.neitherProb).toBeCloseTo(1, 12)
    }

    // R/R = (103 - ~98) / (~98 - 94) ≈ 1.25 < 1.6 -> rejected
    const blocked = resolveMakerLadderEntry({
      signal: {
        leg: 'pin',
        legLabel: '插针',
        side: 'buy',
        signalClose: 100,
        stopPrice: 94,
        targetPrice: 103,
        horizonSessions: 10,
        atr: 0.025,
      },
      row: { date: '2026-07-01T01:00:00Z', open: 99.8, high: 101, low: 97, close: 100 },
      index: 10,
      feeRate: 0.001,
    })
    expect(blocked).toBeNull()
  })

  it('preserves geometricPrice while adding sqrtPrice, makerWeight, sqrtPassage, and feeBarrier to orderLadderDiagnostics', () => {
    const diag = evaluateOrderLadderDiagnostics({
      orders: [
        {
          role: '1',
          side: 'buy',
          price: 100,
          targetPrice: 112,
          stopPrice: 90,
          notional: 2500,
          amount: 25,
          formulaHorizonSessions: 16,
        },
        {
          role: '2',
          side: 'buy',
          price: 96,
          targetPrice: 112,
          stopPrice: 90,
          notional: 3500,
          amount: 36.458,
          formulaHorizonSessions: 16,
        },
        {
          role: '3',
          side: 'buy',
          price: 92,
          targetPrice: 112,
          stopPrice: 90,
          notional: 4000,
          amount: 43.478,
          formulaHorizonSessions: 16,
        },
      ],
      side: 'buy',
      markPrice: 100,
      addToPrice: 92,
      stopPrice: 90,
      targetPrice: 112,
      horizonSessions: 16,
      causalState: CAUSAL_STATE,
      roundtripFeeRate: 0.001,
      riskBudget: 0.04,
    })

    expect(diag.orders[1].geometricPrice).toBeCloseTo(Math.sqrt(9200), 12)
    expect(diag.orders[1].sqrtPrice).toBeCloseTo(Math.pow(0.5 * Math.sqrt(100) + 0.5 * Math.sqrt(92), 2), 12)
    const diagWeights = diag.orders.map((o) => o.makerWeight)
    expect(diagWeights.every((w) => w >= 0 && w <= 1)).toBe(true)
    expect(diagWeights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 12)
    expect(diagWeights[2]).toBeGreaterThan(diagWeights[0])
    expect(
      diag.orders[1].sqrtPassage.fillBeforeTargetProb +
        diag.orders[1].sqrtPassage.targetBeforeFillProb +
        diag.orders[1].sqrtPassage.neitherProb,
    ).toBeCloseTo(1, 12)
    expect(diag.sqrtLadderSummary.feeBarrier.passed).toBe(true)
    expect(diag.sqrtLadderSummary.constantRiskWeight).toBeGreaterThan(0)
    expect(diag.sqrtLadderSummary.constantRiskWeight).toBeLessThanOrEqual(1)
  })

  it('first-principles rewrite: interpolateSqrtRungs uniform prior, OrderPlan conditional sqrt(P) ladder, explicit makerFeeRate, and directional stop clamps', () => {
    const rungs = interpolateSqrtRungs({ startPrice: 100, endPrice: 81 })
    expect(rungs.map((r) => r.limitPrice)).toEqual([100, 90.25, 81])
    expect(rungs.map((r) => r.weight)).toEqual([1 / 3, 1 / 3, 1 / 3])

    // Explicit makerFeeRate and omitted feeRate must produce finite feeDrag (never NaN)
    const filledNoFeeArg = resolveMakerLadderEntry({
      signal: {
        leg: 'pin',
        legLabel: '插针',
        side: 'buy',
        signalClose: 100,
        stopPrice: 92,
        targetPrice: 114,
        roundtripFeeRate: 0.001,
        horizonSessions: 12,
      },
      row: { date: '2026-07-01T01:00:00Z', open: 99.5, high: 101, low: 98, close: 100 },
      index: 5,
    })
    expect(filledNoFeeArg).not.toBeNull()
    expect(filledNoFeeArg.feeDrag).toBeCloseTo(0.001 * MAKER_FEE_DISCOUNT_FACTOR, 12)

    const filledExplicitMaker = resolveMakerLadderEntry({
      signal: {
        leg: 'pin',
        legLabel: '插针',
        side: 'buy',
        signalClose: 100,
        stopPrice: 92,
        targetPrice: 114,
        horizonSessions: 12,
      },
      row: { date: '2026-07-01T01:00:00Z', open: 99.5, high: 101, low: 98, close: 100 },
      index: 5,
      feeRate: 0.001,
      makerFeeRate: 0.0002,
    })
    expect(filledExplicitMaker.feeDrag).toBeCloseTo(0.0002, 12)

    // orderPlanExecution uses path-conditioned OU sqrt(P) ladder
    const buyMarket = {
      rows: 120,
      markPrice: 90,
      costAnchor: 100,
      costRecent: 100,
      costLow: 95,
      costHigh: 105,
      costDistance: -0.1,
      annualVol: 0.4,
      atrPercent: 0.02,
      momentumFast: 0.03,
      momentumSlow: 0.01,
      costSlopeRecent: 0,
    }
    const graph = buildDecisionGraph({
      market: buyMarket,
      input: {
        entryPrice: 100,
        formulaHorizonSessions: 13,
        formulaHorizonState: {
          context: {
            mode: 'formula-derived',
            side: 'long',
            cycleStartPrice: 90,
            anchorPrice: 100,
            targetPrice: 95,
            targetSource: 'adaptive-cost-lower',
            halfLifeSessions: 13,
            availableAt: 'test:close',
            executionAuthority: 'none',
          },
        },
        iv: 0.4,
        deltaSlope: 0.3,
        exitTargetReturn: 0,
        capital: 10000,
        baseNotional: 0,
        strategyProfile: 'balanced',
        tradingDaysPerYear: 252,
        dynamicHoldingGate: {
          status: '观察',
          candidateStatus: '观察',
          phase: 'repair-start',
          blockedReasons: [],
          executionAuthority: 'none',
        },
      },
    })
    expect(graph.plan.primaryOrders.length).toBeGreaterThanOrEqual(2)
    const p0 = graph.plan.primaryOrders[0].price
    const p1 = graph.plan.primaryOrders[1].price
    expect(p0).toBeGreaterThan(p1)
    const totalPlanned = graph.plan.primaryOrders.reduce((s, o) => s + o.notional, 0)
    expect(totalPlanned).toBeCloseTo(graph.position.maxNotional, 6)
    expect(graph.plan.primaryOrders.every((o) => o.notional > 0 && o.conditionalWinProb > 0)).toBe(true)

    // orderPlanTiming clamps wide long stop via Math.max (>= markPrice*(1-maxRiskDistance))
    // and wide short stop via Math.min (<= markPrice*(1+maxRiskDistance))
    const longTiming = buildEntryTiming(
      buyMarket,
      { long: { low: 50, cost: 90, high: 120 }, short: { low: 80, cost: 100, high: 120 } },
      undefined,
      {
        formulaHorizonSessions: 13,
        formulaHorizonSide: 'long',
        horizonAnchorPrice: 100,
        horizonTargetPrice: 95,
        horizonHalfLifeSessions: 13,
        iv: 0.4,
        tradingDaysPerYear: 252,
        maxRiskDistance: 0.1,
      },
    )
    expect(longTiming.side).toBe('buy')
    expect(longTiming.stop).toBeCloseTo(90 * 0.9, 12)

    const sellMarket = { ...buyMarket, markPrice: 110, costDistance: 0.1, momentumFast: -0.03 }
    const shortTiming = buildEntryTiming(
      sellMarket,
      { long: { low: 90, cost: 100, high: 120 }, short: { low: 90, cost: 100, high: 160 } },
      undefined,
      {
        formulaHorizonSessions: 13,
        formulaHorizonSide: 'short',
        horizonAnchorPrice: 100,
        horizonTargetPrice: 105,
        horizonHalfLifeSessions: 13,
        iv: 0.4,
        tradingDaysPerYear: 252,
        maxRiskDistance: 0.1,
      },
    )
    expect(shortTiming.side).toBe('sell')
    expect(shortTiming.stop).toBeCloseTo(110 * 1.1, 12)
  })
})
