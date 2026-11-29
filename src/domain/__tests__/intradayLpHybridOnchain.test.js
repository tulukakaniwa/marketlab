import { describe, expect, it } from 'vitest'
import { evaluateIntradayLpHybrid, evaluateIntradayLpState } from '../strategy-planning/intradayLpHybridEngine.js'
import { resolveHybridDeltaCorridor } from '../strategy-planning/intradayLpHybridHelpers.js'

describe('intradayLpHybridEngine onchain-v3-hedged & jump shock invariants', () => {
  it('forwards nextPrice, sigmaDiffBar, and sigmaJumpBar to compute exact jump bleed in evaluateIntradayLpState', () => {
    const baseOnchain = {
      markPrice: 3000,
      utc24hVwap: 3000,
      funding8hVwap: 3000,
      deltaLow: 2920,
      deltaHigh: 3080,
      ledgerMode: 'onchain-v3-hedged',
      annualVol: 0.65,
      barsPerYear: 35040,
      sigmaDiffBar: 0.003,
      sigmaJumpBar: 0.02,
      curvatureBleedPerBar: null,
    }
    const flat = evaluateIntradayLpState({ ...baseOnchain, nextPrice: 3000 })
    const jump = evaluateIntradayLpState({ ...baseOnchain, nextPrice: 2700 })
    expect(jump.ledger.exactJumpBleed).toBeGreaterThan(flat.ledger.exactJumpBleed)
    expect(jump.curvatureBleedPerBar).toBeGreaterThan(flat.curvatureBleedPerBar)
    expect(jump.netCarryPerBar).toBeLessThan(flat.netCarryPerBar)
  })

  it('enters lp-carry in onchain-v3-hedged mode and forwards fundingRate when fundingCarryPerBar is omitted', () => {
    const startMs = Date.parse('2026-04-01T00:00:00.000Z')
    const lpRangeRows = Array.from({ length: 120 }, (_, i) => {
      const ts = startMs + i * 15 * 60_000
      const close = 3000 * (1 + 0.0025 * Math.sin(i * 0.45))
      return {
        date: new Date(ts).toISOString(),
        timestamp: ts,
        open: close * 0.9995,
        high: close * 1.002,
        low: close * 0.998,
        close,
        volume: 160,
      }
    })
    const onchainRes = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: lpRangeRows,
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.001,
    })
    expect(onchainRes.strategyPath.some((p) => p.mode === 'lp-carry')).toBe(true)

    const fundingState = evaluateIntradayLpState({
      ledgerMode: 'cex-perp-mm',
      markPrice: 3000,
      utc24hVwap: 3000,
      funding8hVwap: 3000,
      deltaLow: 2920,
      deltaHigh: 3080,
      annualVol: 0.35,
      barsPerYear: 35040,
      fundingRate: 0.005,
    })
    expect(fundingState.ledger.fundingCashflow).toBeGreaterThan(0)
  })

  it('uses instantaneous Yang-Zhang floor in resolveHybridDeltaCorridor and blocks flash-wick/crash jump bars from lp-carry', () => {
    const corridor = resolveHybridDeltaCorridor({
      row: { open: 3000, high: 3090, low: 2910, close: 3002 },
      market: { costAnchor: 3000, yangZhangAnnualVol: 1.9, annualVol: 1.9, windowSpec: { recent: 4 } },
      micro: { utc24hVwap: 3000, funding8hVwap: 3000, deseasonalizedVolatility: 0.85 },
      annualBars: 35040,
    })
    expect(corridor.iv).toBeCloseTo(1.9, 12)

    const startMs = Date.UTC(2026, 2, 1, 0, 0, 0)
    const calmFlash = Array.from({ length: 65 }, (_, i) => {
      const ts = startMs + i * 15 * 60_000
      const base = 3000 * (1 + 0.004 * Math.sin(i * 0.45))
      return {
        date: new Date(ts).toISOString(),
        timestamp: ts,
        open: base * 0.999,
        high: base * 1.004,
        low: base * 0.996,
        close: base,
        volume: 180,
      }
    })
    const flashRows = calmFlash.map((r, i) =>
      i === 55 ? { ...r, open: 3000, high: 3090, low: 2910, close: 3002, volume: 800 } : r,
    )
    const flash2Rows = calmFlash.map((r, i) =>
      i === 55 ? { ...r, open: 3000, high: 3060, low: 2940, close: 3002, volume: 800 } : r,
    )
    const flashRes = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: flashRows,
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.0005,
    })
    expect(flashRes.strategyPath[55].mode).toBe('flat')
    expect(flashRes.strategyPath[55].netCarryPerBar).toBeLessThan(0)

    const c003 = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: calmFlash,
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.003,
    })
    const flash003Res = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: flashRows,
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.003,
    })
    expect(flash003Res.strategyPath[54].mode).toBe('lp-carry')
    expect(flash003Res.strategyPath[55].mode).not.toBe('lp-carry')
    expect(flash003Res.strategyPath[55].mode).toBe('flat')
    expect(flash003Res.trades.find((t) => t.exitDate === flashRows[55].date)?.reason).toBe('跳跃流血撤池')
    expect(flash003Res.strategyPath[55].strategyEquity).toBeLessThan(c003.strategyPath[55].strategyEquity)
    expect(flash003Res.realizedEquity).toBeLessThanOrEqual(c003.realizedEquity)

    const flash003Wick2 = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: flash2Rows,
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.003,
    })
    expect(flash003Wick2.strategyPath[55].mode).not.toBe('lp-carry')
    expect(flash003Wick2.trades.find((t) => t.exitDate === flash2Rows[55].date)?.reason).toBe('跳跃流血撤池')
    expect(flash003Wick2.realizedEquity).toBeLessThanOrEqual(c003.realizedEquity)

    const c010 = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: calmFlash,
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.01,
    })
    const flash010Res = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: flashRows,
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.01,
    })
    expect(flash010Res.strategyPath[55].mode).not.toBe('lp-carry')
    expect(flash010Res.trades.find((t) => t.exitDate === flashRows[55].date)?.reason).toBe('跳跃流血撤池')
    expect(flash010Res.realizedEquity).toBeLessThanOrEqual(c010.realizedEquity)

    const crashRows = Array.from({ length: 65 }, (_, i) => {
      const ts = startMs + i * 15 * 60_000
      let close = 300 * (1 + 0.004 * Math.sin(i * 0.45))
      let high = close * 1.004
      let low = close * 0.996
      let open = close * 0.999
      let volume = 180
      if (i === 50) {
        open = 300
        close = 273
        high = 301
        low = 270
        volume = 900
      } else if (i === 51) {
        open = 273
        close = 283.92
        high = 295
        low = 260
        volume = 700
      } else if (i === 52) {
        open = 283.92
        close = 266.88
        high = 286
        low = 262
        volume = 850
      } else if (i === 53) {
        open = 266.88
        close = 277.56
        high = 288
        low = 254
        volume = 750
      } else if (i === 54) {
        open = 277.56
        close = 260.91
        high = 279
        low = 256
        volume = 800
      } else if (i === 55) {
        open = 260.91
        close = 271.35
        high = 282
        low = 248
        volume = 750
      } else if (i > 55) {
        close = 271.35 * (1 + 0.004 * Math.sin(i * 0.45))
        open = close * 0.999
        high = close * 1.004
        low = close * 0.996
      }
      return { date: new Date(ts).toISOString(), timestamp: ts, open, high, low, close, volume }
    })
    const crashRes = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: crashRows,
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.003,
      fundingRate: 0.001,
    })
    for (let i = 50; i <= 55; i += 1) {
      expect(crashRes.strategyPath[i].mode).not.toBe('lp-carry')
    }

    const makeCalm = (scale) =>
      Array.from({ length: 80 }, (_, i) => {
        const ts = startMs + i * 15 * 60_000
        const close = scale * (1 + 0.0025 * Math.sin(i * 0.45))
        return {
          date: new Date(ts).toISOString(),
          timestamp: ts,
          open: close * 0.9995,
          high: close * 1.002,
          low: close * 0.998,
          close,
          volume: 160,
        }
      })
    const eq300 = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: makeCalm(300),
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.003,
    })
    const eq60k = evaluateIntradayLpHybrid({
      ledgerMode: 'onchain-v3-hedged',
      rows: makeCalm(60000),
      barsPerYear: 35040,
      interval: '15m',
      poolFeeTier: 0.003,
    })
    expect(eq300.strategyPath.every((p) => p.mode === 'lp-carry')).toBe(true)
    expect(eq60k.realizedEquity).toBeCloseTo(eq300.realizedEquity, 8)
  })
})
