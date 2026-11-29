import { describe, expect, it } from 'vitest'
import {
  analyzeIntradayMicrostructure,
  buildDualResetSessionVwapPath,
  buildFractalMacroAnchorPath,
  classifyUtcSession,
} from '../market-data/intradayMicrostructure.js'

function makeMultiDay15mRows(count, startIso = '2026-07-01T00:00:00.000Z') {
  const startMs = Date.parse(startIso)
  return Array.from({ length: count }, (_, idx) => {
    const ts = startMs + idx * 15 * 60000
    const close = 3000 + 20 * Math.sin(idx / 7) + idx * 0.2
    return {
      date: new Date(ts).toISOString(),
      timestamp: ts,
      open: close - 2,
      high: close + 6,
      low: close - 6,
      close,
      volume: 100 + (idx % 96) * 5,
    }
  })
}

describe('R3.1 & R3.2 causal intraday microstructure operators', () => {
  it('enforces strict < t prefix causality even when future bars have 1000x volume and volatility spikes', () => {
    const prefix = makeMultiDay15mRows(220)
    const futureSpikes = makeMultiDay15mRows(40, new Date(prefix.at(-1).timestamp + 15 * 60000).toISOString()).map(
      (row, offset) => ({
        ...row,
        open: 3000,
        high: 12000 + offset * 100,
        low: 500,
        close: offset % 2 === 0 ? 9000 : 1200,
        volume: row.volume * 1000,
      }),
    )

    const prefixResult = analyzeIntradayMicrostructure(prefix, { interval: '15m' })
    const fullResult = analyzeIntradayMicrostructure([...prefix, ...futureSpikes], { interval: '15m' })

    expect(prefixResult.futureRowsUsed).toBe(false)
    expect(prefixResult.path).toHaveLength(prefix.length)
    expect(fullResult.path.slice(0, prefix.length)).toEqual(prefixResult.path)
  })

  it('classifies UTC sessions (asia, europe, us, off-peak, eu-us-overlap) and daily fallback', () => {
    const spec = { isIntraday: true, intervalMinutes: 15, slotsPerDay: 96 }
    expect(classifyUtcSession(Date.parse('2026-07-01T00:00:00Z'), spec)).toMatchObject({
      utcSlot: 0,
      sessionId: 'asia',
      isAsia: true,
      isEuUsOverlap: false,
    })
    expect(classifyUtcSession(Date.parse('2026-07-01T13:15:00Z'), spec)).toMatchObject({
      sessionId: 'europe',
      isEurope: true,
      isEuUsOverlap: true,
      displaySessionLabel: '欧美重叠',
    })
    expect(classifyUtcSession(Date.parse('2026-07-01T15:00:00Z'), spec)).toMatchObject({
      sessionId: 'us',
      isUs: true,
      isEuUsOverlap: true,
    })
    expect(classifyUtcSession(Date.parse('2026-07-01T18:30:00Z'), spec)).toMatchObject({
      sessionId: 'us',
      isUs: true,
      isEuUsOverlap: false,
    })
    expect(classifyUtcSession(Date.parse('2026-07-01T22:00:00Z'), spec)).toMatchObject({
      sessionId: 'off-peak',
      isOffPeak: true,
    })
    expect(classifyUtcSession(Date.parse('2026-07-01T00:00:00Z'), { isIntraday: false })).toMatchObject({
      utcSlot: 0,
      sessionId: 'daily',
      isEuUsOverlap: false,
    })
  })

  it('matches O(N^2) rolling typical-price VWAP identically in O(N) buildFractalMacroAnchorPath and flags waterfall/bull regimes', () => {
    const rows = makeMultiDay15mRows(80)
    const macroPath = buildFractalMacroAnchorPath(rows)
    expect(macroPath).toHaveLength(rows.length)

    for (let t = 0; t < rows.length; t += 1) {
      const visible = t + 1
      const wCost = Math.max(5, Math.floor(Math.sqrt(visible)))
      const wMacro = Math.min(visible, 3 * wCost)
      const slice = rows.slice(visible - wMacro, visible)
      const volSum = slice.reduce((acc, r) => acc + r.volume, 0)
      const directVwap = slice.reduce((acc, r) => acc + ((r.high + r.low + r.close) / 3) * r.volume, 0) / volSum
      expect(macroPath[t].macroAnchor).toBeCloseTo(directVwap, 10)
    }

    const waterfallRows = makeMultiDay15mRows(40).map((row, idx) => {
      const close = idx < 20 ? 3000 : 3000 - (idx - 19) * 55
      return { ...row, open: close + 10, high: close + 15, low: close - 10, close }
    })
    const wf = analyzeIntradayMicrostructure(waterfallRows, { interval: '15m' })
    expect(wf.latest.isWaterfall).toBe(true)
    expect(wf.latest.macroTrend).toBe('waterfall')
    expect(wf.latest.allowLongDip).toBe(false)
  })

  it('Challenge 3 regression: avoids Float64 catastrophic cancellation after 1e14 historical volume spikes', () => {
    const rows = Array.from({ length: 60 }, (_, idx) => {
      const ts = Date.parse('2026-07-01T00:00:00.000Z') + idx * 15 * 60000
      const isSpike = idx === 2
      const close = isSpike ? 50000 : 60000
      return {
        date: new Date(ts).toISOString(),
        timestamp: ts,
        open: close,
        high: close,
        low: close,
        close,
        volume: isSpike ? 1e14 : 1,
      }
    })
    const macroPath = buildFractalMacroAnchorPath(rows)
    expect(macroPath.at(-1).macroAnchor).toBeCloseTo(60000, 12)
  })

  it('detects 5m crypto waterfall & unidirectional bull regimes scale-invariantly via cost-band half-width', () => {
    const startMs = Date.parse('2026-07-01T00:00:00.000Z')
    // 5m waterfall where per-bar drops are ~0.2% (smaller than daily 0.8%/1.4% thresholds)
    const wf5m = Array.from({ length: 48 }, (_, idx) => {
      const ts = startMs + idx * 5 * 60000
      const close = idx < 20 ? 60000 : 60000 * Math.pow(0.998, idx - 19)
      return {
        date: new Date(ts).toISOString(),
        timestamp: ts,
        open: close * 1.0005,
        high: close * 1.001,
        low: close * 0.999,
        close,
        volume: 100,
      }
    })
    const wfRes = analyzeIntradayMicrostructure(wf5m, { interval: '5m' })
    expect(wfRes.latest.isWaterfall).toBe(true)
    expect(wfRes.latest.macroTrend).toBe('waterfall')
    expect(wfRes.latest.allowLongDip).toBe(false)

    // 5m unidirectional bull where per-bar rises are ~0.2%
    const bull5m = Array.from({ length: 48 }, (_, idx) => {
      const ts = startMs + idx * 5 * 60000
      const close = idx < 20 ? 60000 : 60000 * Math.pow(1.0022, idx - 19)
      return {
        date: new Date(ts).toISOString(),
        timestamp: ts,
        open: close * 0.9995,
        high: close * 1.001,
        low: close * 0.999,
        close,
        volume: 100,
      }
    })
    const bullRes = analyzeIntradayMicrostructure(bull5m, { interval: '5m' })
    expect(bullRes.latest.isUnidirectionalBull).toBe(true)
    expect(bullRes.latest.macroTrend).toBe('unidirectional-bull')
    expect(bullRes.latest.allowShortFade).toBe(false)
  })

  it('bounds deseasonalizedVolatility and deseasonalizedAtr at slotSampleCount=1 after a flat zero-return slot bar', () => {
    const startMs = Date.parse('2026-07-01T00:00:00.000Z')
    const rows = Array.from({ length: 160 }, (_, idx) => {
      const ts = startMs + idx * 15 * 60000
      // Bar 51 (same UTC slot as bar 147 = 51 + 96) is completely flat with zero return & zero TR
      const prevClose = idx === 0 ? 100 : 100 + Math.sin((idx - 1) / 4) * 0.2
      const close = idx === 51 ? prevClose : 100 + Math.sin(idx / 4) * 0.2
      const spread = idx === 51 ? 0 : 0.05
      return {
        date: new Date(ts).toISOString(),
        timestamp: ts,
        open: close,
        high: close + spread,
        low: close - spread,
        close,
        volume: 100,
      }
    })

    const res = analyzeIntradayMicrostructure(rows, { interval: '15m' })
    const bar147 = res.path[147]
    expect(bar147.slotSampleCount).toBe(1)
    expect(bar147.deseasonalizedVolatility).toBeLessThan(0.5)
    expect(bar147.deseasonalizedVolatility).toBeLessThan(bar147.annualVol * 2)
    expect(bar147.deseasonalizedAtr).toBeLessThan(2)
  })

  it('resets A_UTC24h at 00:00 UTC and A_8h at 00:00/08:00/16:00 UTC with exact volume-weighted std bands', () => {
    const rows = [
      // Window 0 (00:00 UTC day 1, 8h window 0)
      { date: '2026-07-01T01:00:00Z', open: 100, high: 102, low: 98, close: 100, volume: 10 },
      { date: '2026-07-01T02:00:00Z', open: 110, high: 112, low: 108, close: 110, volume: 30 },
      // Window 1 (08:00 UTC day 1 -> A_8h resets, A_UTC24h continues)
      { date: '2026-07-01T08:00:00Z', open: 120, high: 120, low: 120, close: 120, volume: 20 },
      // Window 2 (16:00 UTC day 1 -> A_8h resets again)
      { date: '2026-07-01T16:00:00Z', open: 130, high: 130, low: 130, close: 130, volume: 40 },
      // Day 2 00:00 UTC -> BOTH reset
      { date: '2026-07-02T00:00:00Z', open: 140, high: 140, low: 140, close: 140, volume: 5 },
    ]
    const vwapPath = buildDualResetSessionVwapPath(rows)

    // At index 1: typ0=100 (w=10), typ1=110 (w=30) -> mean = 107.5, var = (10*(100-107.5)^2 + 30*(110-107.5)^2)/40 = 18.75
    expect(vwapPath[1].utc24hVwap).toBeCloseTo(107.5, 12)
    expect(vwapPath[1].utc24hStd).toBeCloseTo(Math.sqrt(18.75), 12)
    expect(vwapPath[1].utc24hUpper).toBeCloseTo(107.5 + Math.sqrt(18.75), 12)
    expect(vwapPath[1].utc24hLower).toBeCloseTo(107.5 - Math.sqrt(18.75), 12)
    expect(vwapPath[1].funding8hVwap).toBeCloseTo(107.5, 12)

    // At index 2 (08:00 UTC): 8h resets to 120 (std 0), while 24h carries 100*10 + 110*30 + 120*20 / 60 = 111.6667
    expect(vwapPath[2].funding8hVwap).toBeCloseTo(120, 12)
    expect(vwapPath[2].funding8hBarCount).toBe(1)
    expect(vwapPath[2].utc24hVwap).toBeCloseTo((100 * 10 + 110 * 30 + 120 * 20) / 60, 12)
    expect(vwapPath[2].utc24hBarCount).toBe(3)

    // At index 3 (16:00 UTC): 8h resets again to 130
    expect(vwapPath[3].funding8hVwap).toBeCloseTo(130, 12)
    expect(vwapPath[3].funding8hBarCount).toBe(1)

    // At index 4 (Day 2 00:00 UTC): both reset to 140
    expect(vwapPath[4].utc24hVwap).toBeCloseTo(140, 12)
    expect(vwapPath[4].utc24hBarCount).toBe(1)
    expect(vwapPath[4].funding8hVwap).toBeCloseTo(140, 12)
    expect(vwapPath[4].funding8hBarCount).toBe(1)
  })
})
