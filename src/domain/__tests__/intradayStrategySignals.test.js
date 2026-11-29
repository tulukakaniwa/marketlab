import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyzeIntradayMicrostructure } from '../market-data/intradayMicrostructure.js'
import { buildMarketStatePath } from '../market-data/cost.js'
import { evaluateIntradaySpotStrategy } from '../strategy-planning/intradaySpotEngine.js'
import {
  buildCausalSlotImpliedVolQuantiles,
  buildPinSniperTradePlan,
  buildSqueezeBreakoutPlan,
  detectIntradayPinSniperSignalAt,
  shouldExitPreSettlementDecay,
} from '../strategy-planning/intradayStrategySignals.js'

function makeIntradaySeries(count, builder) {
  const startMs = Date.parse('2026-04-01T00:00:00.000Z')
  let prev = 60000
  return Array.from({ length: count }, (_, i) => {
    const ts = startMs + i * 15 * 60_000
    const { close, lowMult = 0.998, highMult = 1.002, volume = 120 } = builder(i, prev)
    const open = prev
    const rc = Number(close.toFixed(2))
    const high = Number((Math.max(open, rc) * highMult).toFixed(2))
    const low = Number((Math.min(open, rc) * lowMult).toFixed(2))
    prev = rc
    return { date: new Date(ts).toISOString(), timestamp: ts, open, high, low, close: rc, volume }
  })
}

describe('intradayStrategySignals (F12 & F13)', () => {
  it('buildPinSniperTradePlan enforces 0.15 < rho < 0.92, GetDelta.low pierce, q=0.68 finite horizon, and 38% profit lock', () => {
    const valid = buildPinSniperTradePlan({
      signalClose: 58200,
      sessionVwap: 60000,
      deltaLow: 58500,
      low: 57900,
      halfLifeBars: 6,
      rho: 0.84,
      stopPrice: 57500,
      feeRate: 0.001,
    })
    expect(valid.eligible).toBe(true)
    expect(valid.recoveryQuantile).toBe(0.68)
    expect(valid.ratchetLockFraction).toBe(0.38)
    expect(valid.horizonBars).toBe(Math.ceil(6 * Math.log2(1 / (1 - 0.68))))
    expect(valid.rungs).toHaveLength(3)
    expect(valid.rungs.every((r) => r.weight >= 0 && r.weight <= 1)).toBe(true)
    expect(valid.rungs.reduce((s, r) => s + r.weight, 0)).toBeCloseTo(1, 12)
    expect(valid.ladderOptimization?.allBlocked).toBe(false)

    expect(
      buildPinSniperTradePlan({
        signalClose: 58200,
        sessionVwap: 60000,
        deltaLow: 58500,
        halfLifeBars: 6,
        rho: 0.15,
        stopPrice: 57500,
      }).eligible,
    ).toBe(false)

    expect(
      buildPinSniperTradePlan({
        signalClose: 58200,
        sessionVwap: 60000,
        deltaLow: 58500,
        halfLifeBars: 6,
        rho: 0.92,
        stopPrice: 57500,
      }).eligible,
    ).toBe(false)

    expect(
      buildPinSniperTradePlan({
        signalClose: 58600,
        sessionVwap: 60000,
        deltaLow: 58500,
        low: 58550,
        halfLifeBars: 6,
        rho: 0.8,
        stopPrice: 57500,
      }).eligible,
    ).toBe(false)
  })

  it('buildSqueezeBreakoutPlan enforces <= 25% quantile, V_tilde >= 1.6, 6*f & R/R >= 1.6, and uncapped right-tail exit', () => {
    const ok = buildSqueezeBreakoutPlan({
      signalClose: 61500,
      costLow: 60400,
      slotImpliedVolQuantile: 0.2,
      slotVolumeRatio: 1.75,
      feeRate: 0.001,
    })
    expect(ok.eligible).toBe(true)
    expect(ok.targetPrice).toBeNull()
    expect(ok.trailMode).toBe('uncapped-cost-low-close')
    expect(ok.ratchetLockFraction).toBe(0.15)
    expect(ok.ratchetTrigger).toBeCloseTo(61500 + 2.5 * (61500 - ok.stopPrice), 8)

    expect(
      buildSqueezeBreakoutPlan({
        signalClose: 61500,
        costLow: 60400,
        slotImpliedVolQuantile: 0.26,
        slotVolumeRatio: 2.0,
      }).eligible,
    ).toBe(false)

    expect(
      buildSqueezeBreakoutPlan({
        signalClose: 61500,
        costLow: 60400,
        slotImpliedVolQuantile: 0.1,
        slotVolumeRatio: 1.59,
      }).eligible,
    ).toBe(false)
  })

  it('shouldExitPreSettlementDecay triggers only inside settlement window when unescaped and momentum decayed', () => {
    expect(
      shouldExitPreSettlementDecay({
        entryPrice: 60000,
        currentClose: 60100,
        atr: 350,
        minutesToSettlement: 20,
        momentum: 0,
      }),
    ).toBe(true)
    expect(
      shouldExitPreSettlementDecay({
        entryPrice: 60000,
        currentClose: 60100,
        atr: 350,
        minutesToSettlement: 45,
        momentum: -0.002,
      }),
    ).toBe(false)
    expect(
      shouldExitPreSettlementDecay({
        entryPrice: 60000,
        currentClose: 61200,
        atr: 350,
        minutesToSettlement: 10,
        momentum: 0.01,
      }),
    ).toBe(false)
  })

  it('buildCausalSlotImpliedVolQuantiles is strictly prefix-causal when future spikes are appended', () => {
    const rows = makeIntradaySeries(120, (i) => ({ close: 60000 * (1 + 0.0015 * Math.sin(i * 0.5)) }))
    const mutated = rows.map((r, i) => (i >= 90 ? { ...r, close: r.close * 1.5, high: r.high * 1.55 } : r))

    const run = (data) => {
      const states = buildMarketStatePath(data, 35040)
      const micro = analyzeIntradayMicrostructure(data, {
        interval: '15m',
        barsPerYear: 35040,
        marketStates: states,
      }).path
      return buildCausalSlotImpliedVolQuantiles(data, states, micro, 35040)
    }

    expect(run(mutated).slice(0, 90)).toEqual(run(rows.slice(0, 90)))
  })

  it('evaluateIntradaySpotStrategy executes squeeze breakout with initialStop and uncapped costLow exit', () => {
    const rows = makeIntradaySeries(150, (i, prev) => {
      if (i < 120)
        return { close: 60000 * (1 + 0.001 * Math.sin(i * 0.6)), lowMult: 0.999, highMult: 1.001, volume: 65 }
      if (i === 120) return { close: 60000 * 1.035, highMult: 1.005, volume: 350 }
      if (i < 136) return { close: prev * 1.005, volume: 220 }
      return { close: prev * 0.99, lowMult: 0.992, volume: 180 }
    })
    const report = evaluateIntradaySpotStrategy({
      strategyId: 'session-squeeze-breakout',
      rows,
      barsPerYear: 35040,
      interval: '15m',
      feeRate: 0.0005,
    })
    expect(report.trades.length).toBeGreaterThan(0)
    expect(report.trades[0].targetPrice).toBeNull()
    expect(report.trades[0].initialStop).toBeGreaterThan(0)
  })

  it('detectIntradayPinSniperSignalAt rejects anchor-collapse bar 33 and detects bidirectional stationary pins', () => {
    const btcPath = path.resolve(process.cwd(), 'public/data/crypto-intraday/BTCUSDT-15m.json')
    const parsedBtc = JSON.parse(fs.readFileSync(btcPath, 'utf8'))
    const btcRows = parsedBtc.bars ?? parsedBtc
    const btcStates = buildMarketStatePath(btcRows, 35040)
    const btcMicro = analyzeIntradayMicrostructure(btcRows, {
      interval: '15m',
      barsPerYear: 35040,
      marketStates: btcStates,
    }).path

    expect(
      detectIntradayPinSniperSignalAt({
        index: 33,
        rows: btcRows,
        states: btcStates,
        microPath: btcMicro,
        barsPerYear: 35040,
        feeRate: 0.001,
      }),
    ).toBeNull()

    const ethPath = path.resolve(process.cwd(), 'public/data/crypto-intraday/ETHUSDT-15m.json')
    const ethRows = JSON.parse(fs.readFileSync(ethPath, 'utf8')).bars
    const ethStates = buildMarketStatePath(ethRows, 35040)
    const ethMicro = analyzeIntradayMicrostructure(ethRows, {
      interval: '15m',
      barsPerYear: 35040,
      marketStates: ethStates,
    }).path
    const buySig = detectIntradayPinSniperSignalAt({
      index: 73,
      rows: ethRows,
      states: ethStates,
      microPath: ethMicro,
      barsPerYear: 35040,
      feeRate: 0.001,
    })
    expect(buySig?.side).toBe('buy')
    expect(buySig.stopPrice).toBeLessThanOrEqual(Math.min(ethRows[72].low, ethRows[73].low))

    const bnbPath = path.resolve(process.cwd(), 'public/data/crypto-intraday/BNBUSDT-15m.json')
    const bnbRows = JSON.parse(fs.readFileSync(bnbPath, 'utf8')).bars
    const bnbStates = buildMarketStatePath(bnbRows, 35040)
    const bnbMicro = analyzeIntradayMicrostructure(bnbRows, {
      interval: '15m',
      barsPerYear: 35040,
      marketStates: bnbStates,
    }).path
    const sellSig = detectIntradayPinSniperSignalAt({
      index: 184,
      rows: bnbRows,
      states: bnbStates,
      microPath: bnbMicro,
      barsPerYear: 35040,
      feeRate: 0.001,
    })
    expect(sellSig?.side).toBe('sell')
    expect(sellSig.stopPrice).toBeGreaterThanOrEqual(Math.max(bnbRows[183].high, bnbRows[184].high))
  })
})
