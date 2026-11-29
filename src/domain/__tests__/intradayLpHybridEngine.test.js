import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { evaluateIntradayLpHybrid, evaluateIntradayLpState } from '../strategy-planning/intradayLpHybridEngine.js'
import {
  buildTransitionBreakoutSignal,
  openNeutralLp,
  resolveLpExitReason,
} from '../strategy-planning/intradayLpHybridHelpers.js'

const BASE_STATE = {
  markPrice: 3000,
  utc24hVwap: 3000,
  funding8hVwap: 3000,
  deltaLow: 2920,
  deltaHigh: 3080,
  feeCarryPerBar: 0.0003,
  fundingCarryPerBar: 0.00005,
  curvatureBleedPerBar: 0.0002,
}

function makeRangeToBreakoutRows(count = 140) {
  const startMs = Date.parse('2026-04-01T00:00:00.000Z')
  let prev = 3000
  return Array.from({ length: count }, (_, i) => {
    const ts = startMs + i * 15 * 60_000
    let close = 3000 * (1 + 0.0025 * Math.sin(i * 0.45))
    let vol = 140
    if (i >= 115) {
      close = prev * (i === 115 ? 1.032 : 1.004)
      vol = 360
    }
    const open = prev
    const rc = Number(close.toFixed(4))
    prev = rc
    return {
      date: new Date(ts).toISOString(),
      timestamp: ts,
      open,
      high: Number((Math.max(open, rc) * 1.002).toFixed(4)),
      low: Number((Math.min(open, rc) * 0.998).toFixed(4)),
      close: rc,
      volume: vol,
    }
  })
}

describe('intradayLpHybridEngine (F14)', () => {
  it('enforces 1.15x carry-vs-bleed threshold and dual-anchor convergence for lp-carry across dual physical ledgers', () => {
    const active = evaluateIntradayLpState(BASE_STATE)
    expect(active.mode).toBe('lp-carry')
    expect(active.ledgerMode).toBe('cex-perp-mm')
    expect(active.withdrawLp).toBe(false)
    expect(active.carryToBleedRatio).toBeCloseTo(1.75, 8)
    expect(active.lpInventory).toBeNull()
    expect(active.ledger.spreadCapture).toBeDefined()
    expect(active.ledger.poolFeeCarry).toBeUndefined()

    const onchain = evaluateIntradayLpState({ ...BASE_STATE, ledgerMode: 'onchain-v3-hedged' })
    expect(onchain.mode).toBe('lp-carry')
    expect(onchain.ledgerMode).toBe('onchain-v3-hedged')
    expect(onchain.lpInventory?.value).toBeGreaterThan(0)
    expect(onchain.ledger.poolFeeCarry).toBeDefined()

    const lowCarry = evaluateIntradayLpState({ ...BASE_STATE, feeCarryPerBar: 0.00018, fundingCarryPerBar: 0.00002 })
    expect(lowCarry.mode).toBe('flat')

    const diverged = evaluateIntradayLpState({ ...BASE_STATE, funding8hVwap: 3200 })
    expect(diverged.mode).toBe('flat')
    expect(diverged.anchorsConverged).toBe(false)
  })

  it('withdraws LP immediately on symmetric breakout or pin and handles zero bleed safely', () => {
    const p0 = 3000
    const symState = {
      ...BASE_STATE,
      deltaLow: 2920,
      deltaHigh: (p0 * p0) / 2920,
      costLow: 2940,
      costHigh: (p0 * p0) / 2940,
    }
    const breakoutBuy = evaluateIntradayLpState({
      ...symState,
      markPrice: 3100,
      feeCarryPerBar: 0.005,
      currentlyInLp: true,
    })
    const breakoutSell = evaluateIntradayLpState({
      ...symState,
      markPrice: (p0 * p0) / 3100,
      feeCarryPerBar: 0.005,
      currentlyInLp: true,
    })
    expect(breakoutBuy.mode).toBe('breakout-trend')
    expect(breakoutBuy.side).toBe('buy')
    expect(breakoutBuy.withdrawLp).toBe(true)
    expect(breakoutBuy.nextStrategyId).toBe('session-squeeze-breakout')
    expect(breakoutSell.mode).toBe('breakout-trend')
    expect(breakoutSell.side).toBe('sell')
    expect(breakoutSell.withdrawLp).toBe(true)
    expect(breakoutSell.nextStrategyId).toBe('session-squeeze-breakout')

    const pinBuy = evaluateIntradayLpState({
      ...symState,
      markPrice: 2900,
      bar: { open: 2902, high: 2908, low: 2875, close: 2900 },
      currentlyInLp: true,
    })
    const pinSell = evaluateIntradayLpState({
      ...symState,
      markPrice: (p0 * p0) / 2900,
      bar: { open: (p0 * p0) / 2902, high: (p0 * p0) / 2875, low: (p0 * p0) / 2908, close: (p0 * p0) / 2900 },
      currentlyInLp: true,
    })
    expect(pinBuy.mode).toBe('pin-sniper')
    expect(pinBuy.side).toBe('buy')
    expect(pinBuy.withdrawLp).toBe(true)
    expect(pinBuy.nextStrategyId).toBe('intraday-pin-sniper')
    expect(pinSell.mode).toBe('pin-sniper')
    expect(pinSell.side).toBe('sell')
    expect(pinSell.withdrawLp).toBe(true)
    expect(pinSell.nextStrategyId).toBe('intraday-pin-sniper')

    const lpPos = { lowerPrice: 92, upperPrice: 10000 / 92, maxSessions: 12 }
    const market = { costLow: 98, costHigh: 10000 / 98 }
    const idleLpState = { withdrawLp: false, mode: 'lp-carry', anchorsConverged: true }
    expect(
      resolveLpExitReason({
        lpPos,
        row: { close: 96.5 },
        market,
        lpState: idleLpState,
        heldSessions: 2,
        hysteresisBuffer: 0.01,
      }),
    ).toBe('破下轨撤池')
    expect(
      resolveLpExitReason({
        lpPos,
        row: { close: 10000 / 96.5 },
        market,
        lpState: idleLpState,
        heldSessions: 2,
        hysteresisBuffer: 0.01,
      }),
    ).toBe('出上界撤池')

    const zeroBleed = evaluateIntradayLpState({ ...BASE_STATE, curvatureBleedPerBar: 0 })
    expect(zeroBleed.carryToBleedRatio).toBeNull()
    expect(zeroBleed.mode).toBe('lp-carry')
  })

  it('evaluates full intraday-lp-hybrid prefix-causally from lp-carry into breakout-trend', () => {
    const rows = makeRangeToBreakoutRows(140)
    const prefix = evaluateIntradayLpHybrid({
      rows: rows.slice(0, 95),
      barsPerYear: 35040,
      interval: '15m',
      feeCarryPerBar: 0.0003,
      fundingCarryPerBar: 0.00005,
    })
    const full = evaluateIntradayLpHybrid({
      rows,
      barsPerYear: 35040,
      interval: '15m',
      feeCarryPerBar: 0.0003,
      fundingCarryPerBar: 0.00005,
    })

    expect(prefix.strategyPath.some((p) => p.mode === 'lp-carry')).toBe(true)
    expect(full.strategyPath.some((p) => p.mode === 'breakout-trend')).toBe(true)
    for (let i = 0; i < 95; i += 1) {
      expect(full.strategyPath[i].mode).toBe(prefix.strategyPath[i].mode)
      expect(full.strategyPath[i].strategyEquity).toBeCloseTo(prefix.strategyPath[i].strategyEquity, 12)
    }
  })

  it('eliminates 1-bar LP churn on quiet in-range bars and real BTCUSDT-15m data', () => {
    const startMs = Date.parse('2026-04-01T00:00:00.000Z')
    const quietRows = Array.from({ length: 80 }, (_, i) => {
      const ts = startMs + i * 15 * 60_000
      const base = 3000 * (1 + 0.002 * Math.sin(i * 0.6))
      const span = i < 20 ? 0.006 : 0.0004
      return {
        date: new Date(ts).toISOString(),
        timestamp: ts,
        open: base,
        high: Number((base * (1 + span)).toFixed(4)),
        low: Number((base * (1 - span)).toFixed(4)),
        close: Number(base.toFixed(4)),
        volume: 150,
      }
    })
    const quietRes = evaluateIntradayLpHybrid({
      rows: quietRows,
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.001,
    })
    expect(quietRes.trades.filter((t) => t.heldSessions === 1 && t.reason === '状态切换撤池')).toEqual([])

    const btcPath = path.resolve(process.cwd(), 'public/data/crypto-intraday/BTCUSDT-15m.json')
    const parsed = JSON.parse(fs.readFileSync(btcPath, 'utf8'))
    const btcRows = parsed.bars ?? parsed
    const btcRes = evaluateIntradayLpHybrid({
      rows: btcRows,
      barsPerYear: 35040,
      interval: '15m',
      feeRate: 0.001,
    })
    expect(btcRes.trades.filter((t) => t.heldSessions === 1 && t.reason === '状态切换撤池')).toEqual([])
    expect(btcRes.trades.some((t) => t.reason === '收租结算' && t.heldSessions > 1)).toBe(true)
  })

  it('rejects out-of-range gap opens in openNeutralLp', () => {
    const action = { deltaLow: 2920, deltaHigh: 3080, maxSessions: 12 }
    expect(openNeutralLp(action, { date: '2026-04-01T00:00:00.000Z', open: 3090, close: 3085 }, 10)).toBeNull()
    expect(openNeutralLp(action, { date: '2026-04-01T00:00:00.000Z', open: 3080, close: 3070 }, 10)).toBeNull()
    expect(openNeutralLp(action, { date: '2026-04-01T00:00:00.000Z', open: 2920, close: 2930 }, 10)).toBeNull()
    expect(openNeutralLp(action, { date: '2026-04-01T00:00:00.000Z', open: 2900, close: 2910 }, 10)).toBeNull()
    const valid = openNeutralLp(action, { date: '2026-04-01T00:00:00.000Z', open: 3000, close: 3005 }, 10)
    expect(valid?.startPrice).toBe(3000)
  })

  it('enforces clampStopPrice and 6*f fee barrier in buildTransitionBreakoutSignal fallback', () => {
    const rows = [
      { date: '2026-04-01T00:00:00.000Z', open: 99.8, high: 100.1, low: 99.5, close: 100.0, volume: 100 },
      { date: '2026-04-01T00:15:00.000Z', open: 100.0, high: 100.15, low: 99.95, close: 100.1, volume: 120 },
    ]
    const states = [
      { costLow: 99.9, costHigh: 100.5, atrPercent: 0.005, windowSpec: { cost: 12 } },
      { costLow: 100.0, costHigh: 100.5, atrPercent: 0.005, windowSpec: { cost: 12 } },
    ]
    const microPath = [
      { utcSlot: 0, slotVolumeRatio: 1.0, deseasonalizedAtrPct: 0.005 },
      { utcSlot: 1, slotVolumeRatio: 1.0, deseasonalizedAtrPct: 0.005 },
    ]

    const rejected = buildTransitionBreakoutSignal({
      index: 1,
      rows,
      states,
      resolvedFormulas: [],
      microPath,
      slotQuantiles: [0.5, 0.5],
      annualBars: 35040,
      feeRate: 0.001,
      deltaHigh: 100.2,
    })
    expect(rejected).toBeNull()

    const acceptedRows = [
      rows[0],
      { date: '2026-04-01T00:15:00.000Z', open: 100.2, high: 101.4, low: 100.1, close: 101.2, volume: 120 },
    ]
    const accepted = buildTransitionBreakoutSignal({
      index: 1,
      rows: acceptedRows,
      states,
      resolvedFormulas: [],
      microPath,
      slotQuantiles: [0.5, 0.5],
      annualBars: 35040,
      feeRate: 0.001,
      deltaHigh: 104.5,
    })
    expect(accepted?.leg).toBe('session-squeeze-breakout')
    expect(accepted?.feeBarrier?.passed).toBe(true)
  })
})
