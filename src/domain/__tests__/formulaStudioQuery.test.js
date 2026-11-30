import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildFormulaStudioPlayback,
  buildFormulaStudioState,
  buildFormulaStudioSurface,
  buildFormulaStudioWoodbury,
} from '../formula-research/formulaStudioQuery.js'
import { parseCsvText } from '../market-data/ohlcv.js'

function makeIntradayRows(count = 96, { startPrice = 90000, step = 15 * 60_000, pattern = 'oscillate' } = {}) {
  const startMs = Date.UTC(2026, 2, 1, 0, 0, 0)
  const rows = []
  for (let i = 0; i < count; i += 1) {
    const ts = startMs + i * step
    let price
    if (pattern === 'uptrend') {
      price = startPrice * (1 + i * 0.002 + Math.sin(i * 0.25) * 0.004)
    } else if (pattern === 'waterfall') {
      price = startPrice * Math.exp(-0.006 * i)
    } else if (pattern === 'mean-revert') {
      price = startPrice * (1 + Math.sin(i * 0.2) * 0.015)
    } else {
      price = startPrice * (1 + Math.sin(i * 0.35) * 0.012 + Math.cos(i * 0.1) * 0.004)
    }
    const open = price * 0.999
    const close = price
    const high = Math.max(open, close) * 1.003
    const low = Math.min(open, close) * 0.996
    rows.push({
      date: new Date(ts).toISOString(),
      timestamp: ts,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 12) * 15,
    })
  }
  return rows
}

describe('formulaStudioQuery v2 pure domain engine', () => {
  it('returns insufficient status with zero NaNs when rows < 5', () => {
    const res = buildFormulaStudioState({
      rows: makeIntradayRows(3),
      tradingDaysPerYear: 35040,
      cursor: 2,
    })
    expect(res.status).toBe('insufficient')
    expect(res.playbackFrames).toEqual([])
    expect(res.surface3d).toBeNull()
    expect(res.baseline).toBeNull()
  })

  it('builds 13x25 3D exponential GetDelta / V(P) / V"(P) surface mesh and sqrt(P) linearization', () => {
    const rows = makeIntradayRows(96)
    const state = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      interval: '15m',
      cursor: 95,
      sceneId: 'spacetime-surface',
      arbFriction: 0.0005,
      rebalanceCost: 0.001,
    })
    expect(state.status).toBe('ready')
    expect(state.surface3d.waveClamped).toBe(false)
    expect(state.surface3d.deltaBand.mode).toBe('exponential')
    expect(state.surface3d.grid.length).toBe(13)
    expect(state.surface3d.grid[0].length).toBe(25)
    const inRangeCell = state.surface3d.grid[6].find((c) => c.inRange)
    expect(inRangeCell).toBeDefined()
    expect(Number.isFinite(inRangeCell.value)).toBe(true)
    expect(inRangeCell.curvature).toBeLessThan(0)
    expect(inRangeCell.effectiveBleedPerBar).toBeLessThanOrEqual(inRangeCell.bleedPerBar)
    expect(inRangeCell.hysteresisBuffer).toBeGreaterThan(0)
    expect(state.surface3d.sqrtLinearization.rungs.length).toBe(3)
    const [d1, d2] = state.surface3d.sqrtLinearization.deltaSqrtSteps
    expect(Math.abs(d1 - d2)).toBeLessThan(1e-10)
  })

  it('compares finite recovery quantile q=0.68 against near-asymptote q=0.9999', () => {
    const rows = makeIntradayRows(100, { pattern: 'mean-revert' })
    const q68 = buildFormulaStudioState({ rows, tradingDaysPerYear: 35040, cursor: 90, targetQuantile: 0.68 })
    const q9999 = buildFormulaStudioState({ rows, tradingDaysPerYear: 35040, cursor: 90, targetQuantile: 0.9999 })
    expect(q9999.baseline.horizonBars).toBeGreaterThan(q68.baseline.horizonBars)
  })

  it('supports ivDelta/slopeDelta tuning without Pade clamp at extreme omega >= 1 and resets cleanly', () => {
    const rows = makeIntradayRows(80)
    const base = buildFormulaStudioState({ rows, tradingDaysPerYear: 35040, cursor: 79, ivDelta: 0, slopeDelta: 0 })
    const tuned = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 79,
      ivDelta: 0.25,
      slopeDelta: 0.1,
    })
    const reset = buildFormulaStudioState({ rows, tradingDaysPerYear: 35040, cursor: 79, ivDelta: 0, slopeDelta: 0 })
    expect(tuned.baseline.bandUpper).toBeGreaterThan(base.baseline.bandUpper)
    expect(reset.baseline.bandUpper).toBeCloseTo(base.baseline.bandUpper, 12)
    expect(reset.baseline.bandLower).toBeCloseTo(base.baseline.bandLower, 12)

    const extreme = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 79,
      ivDelta: 25,
      horizonDelta: 5000,
    })
    expect(extreme.surface3d.waveClamped).toBe(false)
    expect(extreme.surface3d.deltaBand.mode).toBe('exponential')
    expect(extreme.surface3d.deltaBand.omega).toBeGreaterThanOrEqual(1)
    expect(Number.isFinite(extreme.surface3d.deltaBand.long.high)).toBe(true)
  })

  it('enforces strict causal prefix invariance on v2 playbackFrames', () => {
    const rows = makeIntradayRows(90)
    const prefix = buildFormulaStudioPlayback({ rows: rows.slice(0, 60), tradingDaysPerYear: 35040 })
    const mutatedFull = buildFormulaStudioPlayback({
      rows: rows.map((r, i) => (i >= 60 ? { ...r, close: r.close * 1.9, high: r.high * 1.9, low: r.low * 1.9 } : r)),
      tradingDaysPerYear: 35040,
    })
    expect(prefix.frames.length).toBe(60)
    expect(mutatedFull.frames.slice(0, 60)).toEqual(prefix.frames)
  })

  it('computes causal tail-aware Woodbury decomposition on multi-symbol universe', () => {
    const btc = makeIntradayRows(40, { startPrice: 90000 })
    const eth = makeIntradayRows(40, { startPrice: 3000, pattern: 'mean-revert' })
    const sol = makeIntradayRows(40, { startPrice: 180, pattern: 'uptrend' })
    const wb = buildFormulaStudioWoodbury({
      universe: [
        { symbol: 'BTCUSDT', rows: btc },
        { symbol: 'ETHUSDT', rows: eth },
        { symbol: 'SOLUSDT', rows: sol },
      ],
      rows: btc,
      activeSymbol: 'BTCUSDT',
      cursor: 35,
    })
    expect(wb.status).toBe('ready')
    expect(wb.assetCount).toBe(3)
    expect(wb.rank).toBeGreaterThanOrEqual(1)
    expect(wb.factorVarianceShare + wb.idiosyncraticVarianceShare).toBeCloseTo(1, 10)
    expect(wb.effectiveDiversificationRatio).toBeGreaterThanOrEqual(1)
    expect(wb.tailBetaMap).toBeDefined()
    expect(typeof wb.crashFrameCount).toBe('number')

    const soloSurface = buildFormulaStudioSurface({
      frame: buildFormulaStudioPlayback({ rows: btc, tradingDaysPerYear: 35040 }).frames[35],
      annualBars: 35040,
      sceneId: 'spacetime-surface',
    })
    expect(soloSurface.grid.length).toBe(13)
  })

  it('supports bidirectional buy/sell ladder symmetry, conditional weights, 3 scenes, and PRD polarity flip', () => {
    const csv = readFileSync(resolve('public/data/BTCUSDT-1d.csv'), 'utf8')
    const rows = parseCsvText(csv, { interval: '1d' }).slice(-180)

    const buyState = buildFormulaStudioState({
      rows,
      interval: '1d',
      sample: { symbol: 'BTCUSDT', market: '加密', interval: '1d' },
      cursor: 45,
      sideMode: 'buy',
      fundingRate: 0.002,
      sceneId: 'spacetime-surface',
      surfacePolarity: 1,
    })
    const pbLadder = buyState.playbackFrames[45].ladder
    const pbRungs = pbLadder.rungs.map((r) => r.limitPrice)
    expect(pbLadder.stopPrice).toBeLessThan(pbRungs[2])
    expect(pbRungs[2]).toBeLessThan(pbRungs[1])
    expect(pbRungs[1]).toBeLessThan(pbRungs[0])
    expect(pbRungs[0]).toBeLessThanOrEqual(buyState.playbackFrames[45].markPrice)
    expect(pbLadder.skewFraction).toBeGreaterThan(0)
    expect(pbLadder.rungs.reduce((s, r) => s + r.weight, 0)).toBeLessThanOrEqual(1 + 1e-9)

    const sellState = buildFormulaStudioState({
      rows,
      interval: '1d',
      sample: { symbol: 'BTCUSDT', market: '加密', interval: '1d' },
      cursor: 45,
      sideMode: 'sell',
      fundingRate: -0.002,
      sceneId: 'spacetime-surface',
      surfacePolarity: -1,
    })
    const sellRungs = sellState.surface3d.sqrtLinearization.rungs.map((r) => r.limitPrice)
    expect(sellState.surface3d.sqrtLinearization.stopPrice).toBeGreaterThan(sellRungs[2])
    expect(sellRungs[2]).toBeGreaterThan(sellRungs[1])
    expect(sellRungs[1]).toBeGreaterThan(sellRungs[0])
    expect(sellRungs[0]).toBeGreaterThanOrEqual(sellState.baseline.markPrice)
    expect(buyState.surface3d).not.toEqual(sellState.surface3d)

    const balState = buildFormulaStudioState({
      rows,
      interval: '1d',
      cursor: 45,
      sideMode: 'buy',
      sceneId: 'tactical-ballistics',
      stopPriceOverride: buyState.baseline.markPrice * 0.94,
    })
    const ouState = buildFormulaStudioState({ rows, interval: '1d', cursor: 45, sceneId: 'ou-barrier-wave' })
    expect(balState.surface3d.sceneId).toBe('tactical-ballistics')
    expect(balState.surface3d.grid.length).toBe(17)
    expect(balState.surface3d.ballistics.samplePaths.length).toBe(16)
    expect(balState.baseline.stopPrice).toBeCloseTo(buyState.baseline.markPrice * 0.94, 6)
    expect(ouState.surface3d.sceneId).toBe('ou-barrier-wave')
    expect(ouState.surface3d.grid.length).toBeGreaterThan(0)
    expect(ouState.prdEvaluations.length).toBe(8)
  })
})
