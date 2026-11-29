import { describe, expect, it } from 'vitest'
import { buildMarketStatePath } from '../market-data/cost.js'
import {
  computeTailAwareWoodburyAdjustment,
  computeWoodburyMarginalAdjustment,
  estimateCausalFactorModel,
  getDeltaBands,
  solveTailAwareWoodburyPrecision,
} from '../formulas/core.js'
import { evaluateDualLedgerCarry } from '../strategy-planning/dualPhysicalLedger.js'
import { detectAlphaHybridOpportunity } from '../strategy-planning/alphaHybridHelpers.js'
import { evaluateIntradayLpState } from '../strategy-planning/intradayLpHybridEngine.js'
import { resolveLpExitReason } from '../strategy-planning/intradayLpHybridHelpers.js'
import { buildPinSniperTradePlan, buildSqueezeBreakoutPlan } from '../strategy-planning/intradayStrategySignals.js'
import { clampStopPrice } from '../strategy-planning/makerLadderExecution.js'
import { buildDecisionGraph } from '../strategy-planning/orderPlan.js'
import { createPrng, makeBuyAndMirrorOrderPlanFixtures, normalSample } from './helpers/v2InvariantsFixtures.js'

describe('v2 First-Principles Mathematical Invariants (Invariants 5–6)', () => {
  describe('Invariant 5: 100% Bidirectional Long/Short Mirror Symmetry, Dual Physical Ledgers & Tail Woodbury', () => {
    it('maintains exact long/short mirror symmetry across strategies, stops (Math.max vs Math.min), and orderPlan', () => {
      const p0 = 100
      const buyPin = buildPinSniperTradePlan({
        side: 'buy',
        signalClose: 95,
        sessionVwap: p0,
        deltaLow: 97,
        low: 94.5,
        halfLifeBars: 6,
        rho: 0.84,
        stopPrice: 94,
        annualVol: 0.5,
        barsPerYear: 35040,
        fundingRate: 0.0002,
      })
      const sellPin = buildPinSniperTradePlan({
        side: 'sell',
        signalClose: (p0 * p0) / 95,
        sessionVwap: p0,
        deltaHigh: (p0 * p0) / 97,
        high: (p0 * p0) / 94.5,
        halfLifeBars: 6,
        rho: 0.84,
        stopPrice: (p0 * p0) / 94,
        annualVol: 0.5,
        barsPerYear: 35040,
        fundingRate: -0.0002,
      })
      expect(buyPin.eligible).toBe(true)
      expect(sellPin.eligible).toBe(true)
      expect(buyPin.stopPrice).toBeLessThan(buyPin.signalClose)
      expect(sellPin.stopPrice).toBeGreaterThan(sellPin.signalClose)
      expect(sellPin.horizonBars).toBe(buyPin.horizonBars)

      const buySq = buildSqueezeBreakoutPlan({
        side: 'buy',
        signalClose: 103,
        costLow: 100,
        slotImpliedVolQuantile: 0.2,
        slotVolumeRatio: 1.8,
      })
      const sellSq = buildSqueezeBreakoutPlan({
        side: 'sell',
        signalClose: (p0 * p0) / 103,
        costHigh: 100,
        slotImpliedVolQuantile: 0.2,
        slotVolumeRatio: 1.8,
      })
      expect(buySq.trailMode).toBe('uncapped-cost-low-close')
      expect(sellSq.trailMode).toBe('uncapped-cost-high-close')
      expect(clampStopPrice({ side: 'buy', entryPrice: 100, candidateStop: 80, maxRiskDistance: 0.1 })).toBeCloseTo(
        90,
        12,
      )
      expect(clampStopPrice({ side: 'sell', entryPrice: 100, candidateStop: 120, maxRiskDistance: 0.1 })).toBeCloseTo(
        110,
        12,
      )

      const { buyMarket, sellMarket, buyInput, sellInput } = makeBuyAndMirrorOrderPlanFixtures()
      const buyGraph = buildDecisionGraph({ market: buyMarket, input: buyInput })
      const sellGraph = buildDecisionGraph({ market: sellMarket, input: sellInput })
      expect(buyGraph.decision.timing.side).toBe('buy')
      expect(sellGraph.decision.timing.side).toBe('sell')
      expect(buyGraph.plan.buyOrders.length).toBeGreaterThan(0)
      expect(sellGraph.plan.sellOrders.length).toBeGreaterThan(0)
      expect(buyGraph.position.maxNotional).toBeCloseTo(sellGraph.position.maxNotional, 4)

      const lpSym = {
        utc24hVwap: 100,
        funding8hVwap: 100,
        deltaLow: 96,
        deltaHigh: 10000 / 96,
        costLow: 98,
        costHigh: 10000 / 98,
      }
      const lpUp = evaluateIntradayLpState({ ...lpSym, markPrice: 105 })
      const lpDn = evaluateIntradayLpState({ ...lpSym, markPrice: 10000 / 105 })
      expect(lpUp.mode).toBe('breakout-trend')
      expect(lpDn.mode).toBe('breakout-trend')
      expect(lpUp.side).toBe('buy')
      expect(lpDn.side).toBe('sell')

      const lpCostUp = evaluateIntradayLpState({ ...lpSym, markPrice: 103 })
      const lpCostDn = evaluateIntradayLpState({ ...lpSym, markPrice: 10000 / 103 })
      expect(lpCostUp.mode).toBe('breakout-trend')
      expect(lpCostDn.mode).toBe('breakout-trend')
      expect(lpCostUp.side).toBe('buy')
      expect(lpCostDn.side).toBe('sell')

      expect(
        resolveLpExitReason({
          lpPos: { lowerPrice: 92, upperPrice: 10000 / 92, maxSessions: 12 },
          row: { close: 96.5 },
          market: { costLow: 98, costHigh: 10000 / 98 },
          lpState: { withdrawLp: false, mode: 'lp-carry', anchorsConverged: true },
          heldSessions: 2,
          hysteresisBuffer: 0.01,
        }),
      ).toBe('破下轨撤池')
      expect(
        resolveLpExitReason({
          lpPos: { lowerPrice: 92, upperPrice: 10000 / 92, maxSessions: 12 },
          row: { close: 10000 / 96.5 },
          market: { costLow: 98, costHigh: 10000 / 98 },
          lpState: { withdrawLp: false, mode: 'lp-carry', anchorsConverged: true },
          heldSessions: 2,
          hysteresisBuffer: 0.01,
        }),
      ).toBe('出上界撤池')

      const alphaRows = Array.from({ length: 25 }, (_, i) => ({
        date: `2026-01-${String(i + 1).padStart(2, '0')}`,
        open: 100,
        high: 102,
        low: 98,
        close: 100,
        volume: 100,
      }))
      const makeAlphaRes = (slope, ratio) => {
        const states = alphaRows.map(() => ({
          costAnchor: 100 * ratio,
          costLow: 95,
          costHigh: 10000 / 95,
          annualVol: 0.4,
          yangZhangAnnualVol: 0.4,
          atrPercent: 0.02,
          windowSpec: { cost: 16 },
        }))
        const macroPath = alphaRows.map(() => ({ anchor: 100, slope }))
        return detectAlphaHybridOpportunity({
          resolvedMode: 'cex-perp-mm',
          index: 22,
          rows: alphaRows,
          states,
          resolvedFormulas: [],
          macroPath,
          annualBars: 365,
          feeRate: 0.0005,
          fundingRate: 0.005,
          poolFeeTier: 0.0005,
        })
      }
      const alphaPos = makeAlphaRes(0.025, 1.005)
      const alphaNeg = makeAlphaRes(-0.025, 1 / 1.005)
      expect(alphaPos?.kind).toBe('lp-range')
      expect(alphaNeg?.kind).toBe('lp-range')
      expect(makeAlphaRes(0.025, 1.03)).toBeNull()
      expect(makeAlphaRes(-0.025, 1 / 1.03)).toBeNull()
    })

    it('isolates cex-perp-mm vs onchain-v3-hedged ledgers and down-weights crash-resonant clones in tail Woodbury', () => {
      const cex = evaluateDualLedgerCarry({
        ledgerMode: 'cex-perp-mm',
        markPrice: 100,
        deltaLow: 96,
        deltaHigh: 104,
        bar: { open: 100, high: 101, low: 99, close: 100.2 },
        annualVol: 0.5,
        barsPerYear: 35040,
        fundingRate: 0.0003,
      })
      expect(cex.ledgerMode).toBe('cex-perp-mm')
      expect(cex.spreadCapture).toBeGreaterThan(0)
      expect(cex.poolFeeCarry).toBeUndefined()
      expect(cex.lpInventory).toBeUndefined()

      const onchain = evaluateDualLedgerCarry({
        ledgerMode: 'onchain-v3-hedged',
        markPrice: 100,
        nextPrice: 92,
        deltaLow: 96,
        deltaHigh: 104,
        bar: { open: 100, high: 101, low: 92, close: 92 },
        annualVol: 0.5,
        barsPerYear: 35040,
        poolFeeTier: 0.0005,
      })
      expect(onchain.ledgerMode).toBe('onchain-v3-hedged')
      expect(onchain.exactJumpBleed).toBeGreaterThan(0)
      expect(onchain.hedgeTakerCost).toBeGreaterThan(0)
      expect(onchain.gasFriction).toBeGreaterThan(0)

      const onchain3k = evaluateDualLedgerCarry({
        ledgerMode: 'onchain-v3-hedged',
        markPrice: 3000,
        deltaLow: 2920,
        deltaHigh: 3080,
        bar: { open: 3000, high: 3015, low: 2985, close: 3000 },
        annualVol: 0.4,
        barsPerYear: 35040,
        poolFeeTier: 0.0005,
        liquidity: 1,
      })
      const onchain60k = evaluateDualLedgerCarry({
        ledgerMode: 'onchain-v3-hedged',
        markPrice: 60000,
        deltaLow: 2920 * 20,
        deltaHigh: 3080 * 20,
        bar: { open: 60000, high: 60300, low: 59700, close: 60000 },
        annualVol: 0.4,
        barsPerYear: 35040,
        poolFeeTier: 0.0005,
        liquidity: 250,
      })
      expect(onchain3k.exactJumpBleed).toBeLessThan(0.05)
      expect(Math.abs(onchain3k.exactJumpBleed - onchain60k.exactJumpBleed)).toBeLessThan(1e-12)
      expect(Math.abs(onchain3k.netCarryPerBar - onchain60k.netCarryPerBar)).toBeLessThan(1e-12)

      const rng = createPrng(314)
      const mkt = Array.from({ length: 60 }, (_, t) => (t % 10 === 0 ? -0.05 : 0.003 * normalSample(rng)))
      const panel = [
        { symbol: 'BTC', returns: mkt.map((m) => m + 0.001 * normalSample(rng)) },
        { symbol: 'CLONE', returns: mkt.map((m) => (m < -0.025 ? 1.5 * m : 0.005 * normalSample(rng))) },
      ]
      const base = estimateCausalFactorModel(panel, { lookback: 60 })
      const tail = solveTailAwareWoodburyPrecision({
        returnsMatrix: panel,
        marketReturns: mkt,
        sigmaYzMarket: 0.01,
        tailThresholdSigma: 1.0,
      })
      expect(tail.crashFrameCount).toBeGreaterThan(0)
      expect(
        computeTailAwareWoodburyAdjustment({
          candidateIndex: 1,
          activeWeights: [0.3, 0],
          baseScore: 1,
          tailModel: tail,
        }).adjustedScore,
      ).toBeLessThan(
        computeWoodburyMarginalAdjustment({
          candidateIndex: 1,
          activeWeights: [0.3, 0],
          baseScore: 1,
          factorModel: base,
        }).adjustedScore,
      )
    })
  })

  describe('Invariant 6: Pine Historical Parity Modes Isolated', () => {
    it('preserves explicit adaptive-prefix market state & pade-legacy GetDelta for Pine compatibility', () => {
      const rows = Array.from({ length: 30 }, (_, i) => ({
        date: `2026-01-${String(i + 1).padStart(2, '0')}`,
        open: 100 + i * 0.2,
        high: 102 + i * 0.2,
        low: 98 + i * 0.2,
        close: 100.5 + i * 0.2,
        volume: 100,
      }))
      const legacyState = buildMarketStatePath(rows, { tradingDaysPerYear: 365, mode: 'adaptive-prefix' })
      expect(legacyState.at(-1).windowSpec.mode).toBe('adaptive-prefix')
      const legacyBands = getDeltaBands({
        entryPrice: 100,
        horizonBars: 30,
        iv: 0.5,
        deltaSlope: 0.3,
        barsPerYear: 365,
        mode: 'pade-legacy',
      })
      expect(legacyBands.mode).toBe('pade-legacy')
    })
  })
})
