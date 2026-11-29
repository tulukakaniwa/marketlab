import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCsvText } from '../market-data/ohlcv.js'
import { checkAlphaLpExit } from '../strategy-planning/alphaHybridHelpers.js'
import { evaluateChartStrategy } from '../strategy-planning/chartStrategyEngine.js'
import { detectStrategySignalAt } from '../strategy-planning/chartStrategySignals.js'
import {
  DEFAULT_LADDER_RUNG_COUNT,
  deriveSqrtPriceLadderRungs,
  resolveMakerLadderEntry,
} from '../strategy-planning/makerLadderExecution.js'
import { evaluatePortfolioRotation, scoreRotationCandidate } from '../strategy-planning/portfolioRotationEngine.js'

describe('2nd-Order LP+Carry+Trend Hybrid, sqrt(P) Maker Ladder & Cross-Asset Rotation', () => {
  it('constructs equal-sqrt(P)-spaced Maker limit rungs and applies Maker fee discount on fill', () => {
    const rungs = deriveSqrtPriceLadderRungs({ signalClose: 100, floorPrice: 94, atr: 0.025 })
    expect(rungs).toHaveLength(DEFAULT_LADDER_RUNG_COUNT)
    expect(rungs.reduce((s, r) => s + r.weight, 0)).toBeCloseTo(1, 12)
    expect(rungs[0].limitPrice).toBeGreaterThan(rungs[1].limitPrice)
    expect(rungs[1].limitPrice).toBeGreaterThan(rungs[2].limitPrice)

    // Verify exact arithmetic spacing in sqrt(P) space
    const s0 = Math.sqrt(rungs[0].limitPrice)
    const s1 = Math.sqrt(rungs[1].limitPrice)
    const s2 = Math.sqrt(rungs[2].limitPrice)
    expect(s0 - s1).toBeCloseTo(s1 - s2, 12)

    const filled = resolveMakerLadderEntry({
      signal: {
        leg: 'structural-repair',
        legLabel: '低吸修复',
        side: 'buy',
        signalClose: 100,
        stopPrice: 92,
        targetPrice: 114,
        ratchetTrigger: 109,
        ratchetLockFraction: 0.38,
        trailMode: 'ratchet-profit',
        horizonSessions: 12,
        atr: 0.025,
      },
      row: { date: '2026-05-02', open: 99.8, high: 101.2, low: 97.5, close: 100.5 },
      index: 42,
      feeRate: 0.001,
    })
    expect(filled).not.toBeNull()
    expect(filled.entryPrice).toBeLessThan(100)
    expect(filled.feeDrag).toBeLessThan(0.001)
  })

  it('satisfies strict prefix causality and positive net return in lp-carry-hybrid mode', () => {
    const ethRows = parseCsvText(readFileSync(resolve('public/data/ETHUSDT-1d.csv'), 'utf8'))
    const prefixRows = ethRows.slice(0, 900)
    const prefixRun = evaluateChartStrategy({
      strategyId: 'lp-carry-hybrid',
      rows: prefixRows,
      tradingDaysPerYear: 365,
      feeRate: 0.001,
    })
    const fullRun = evaluateChartStrategy({
      strategyId: 'lp-carry-hybrid',
      rows: ethRows,
      tradingDaysPerYear: 365,
      feeRate: 0.001,
    })

    expect(prefixRun.active).toBe(true)
    for (let i = 0; i < prefixRows.length; i += 1) {
      expect(fullRun.strategyPath[i].strategyStop).toBe(prefixRun.strategyPath[i].strategyStop)
      expect(fullRun.strategyPath[i].strategyTarget).toBe(prefixRun.strategyPath[i].strategyTarget)
      expect(fullRun.strategyPath[i].strategyEquity).toBeCloseTo(prefixRun.strategyPath[i].strategyEquity, 12)
    }
    expect(fullRun.summary.totalNetReturn).toBeGreaterThan(0)

    const ouRows = []
    let x = 0.02
    for (let i = 0; i < 120; i += 1) {
      const dt = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10)
      x = 0.72 * x + 0.004 * Math.sin(i * 1.7)
      const close = 3000 * Math.exp(x)
      ouRows.push({ date: dt, open: close * 0.999, high: close * 1.003, low: close * 0.997, close, volume: 200 })
    }
    const onchainRun = evaluateChartStrategy({
      strategyId: 'lp-carry-hybrid',
      ledgerMode: 'onchain-v3-hedged',
      rows: ouRows,
      tradingDaysPerYear: 365,
      feeRate: 0.001,
      poolFeeTier: 0.003,
    })
    expect(onchainRun.trades.some((t) => t.leg === 'lp-carry-range')).toBe(true)

    const jumpOuRows = ouRows.map((r, i) =>
      i === 55 ? { ...r, open: 3000, high: 3250, low: 2750, close: 3002, volume: 900 } : r,
    )
    const jumpRun = evaluateChartStrategy({
      strategyId: 'lp-carry-hybrid',
      ledgerMode: 'onchain-v3-hedged',
      rows: jumpOuRows,
      tradingDaysPerYear: 365,
      feeRate: 0.001,
      poolFeeTier: 0.003,
    })
    expect(jumpRun.trades.some((t) => t.exitDate === jumpOuRows[55].date && t.reason === '跳跃流血撤池')).toBe(true)

    const calmTrade55 = onchainRun.trades.find((t) => t.entryDate <= ouRows[55].date && t.exitDate >= ouRows[55].date)
    expect(calmTrade55).toBeDefined()
    for (const [hi, lo] of [
      [3090, 2910],
      [3180, 2820],
    ]) {
      const wickRows = ouRows.map((r, i) =>
        i === 55 ? { ...r, open: 3000, high: hi, low: lo, close: 3002, volume: 900 } : r,
      )
      const wickRun = evaluateChartStrategy({
        strategyId: 'lp-carry-hybrid',
        ledgerMode: 'onchain-v3-hedged',
        rows: wickRows,
        tradingDaysPerYear: 365,
        feeRate: 0.001,
        poolFeeTier: 0.003,
      })
      const exit55 = wickRun.trades.find((t) => t.exitDate === wickRows[55].date)
      expect(exit55?.reason).toBe('跳跃流血撤池')
      expect(exit55?.rawNetReturn).toBeLessThan(calmTrade55.rawNetReturn)
    }
  })

  it('recycles idle capital across multiple markets causally while respecting maxSlots', () => {
    const universe = [
      ['BTCUSDT', 'public/data/BTCUSDT-1d.csv', 365],
      ['ETHUSDT', 'public/data/ETHUSDT-1d.csv', 365],
      ['NVDA', 'public/data/NVDA-1d.csv', 252],
      ['300750', 'public/data/300750-1d.csv', 242],
    ].map(([symbol, file, tradingDaysPerYear]) => ({
      symbol,
      label: symbol,
      tradingDaysPerYear,
      rows: parseCsvText(readFileSync(resolve(file), 'utf8')).slice(-950),
    }))

    const rot = evaluatePortfolioRotation({
      universe,
      maxSlots: 3,
      feeRate: 0.001,
      useMakerLadder: true,
    })

    expect(rot.status).toBe('ready')
    expect(rot.executionAuthority).toBe('none')
    expect(rot.summary.closedCount).toBeGreaterThan(0)
    expect(rot.summary.totalNetReturn).toBeGreaterThan(0)
    expect(rot.equityCurve.every((pt) => pt.activeSlots <= 3)).toBe(true)
    expect(
      scoreRotationCandidate({ leg: 'vol-breakout', signalClose: 100, displayTarget: 112, horizonSessions: 12 }, 0.001),
    ).toBeGreaterThan(0)
  })

  it('preserves exact reciprocal mirror symmetry for vol-breakout bearRegime and checkAlphaLpExit boundaries', () => {
    const p0 = 100
    const inv = (p) => (p0 * p0) / p
    const n = 25
    const makeState = (close, costAnchor, costLow, costHigh, costSlopeRecent, momentumSlow) => ({
      markPrice: close,
      costAnchor,
      costLow,
      costHigh,
      costSlopeRecent,
      momentumSlow,
      yangZhangSigmaBar: 0.01,
      annualVol: 0.01 * Math.sqrt(365),
      yangZhangAnnualVol: 0.01 * Math.sqrt(365),
      barsPerYear: 365,
      windowSpec: { cost: 14 },
    })

    const rowsUp = Array.from({ length: n }, (_, i) => ({
      date: `2026-01-${String(i + 1).padStart(2, '0')}`,
      open: i === n - 1 ? 100.8 : 100,
      high: i === n - 1 ? 102.2 : 100.5,
      low: i === n - 1 ? 100.5 : 99.5,
      close: i === n - 1 ? 102 : 100,
      volume: 1000,
    }))
    const rowsDn = rowsUp.map((r) => ({
      ...r,
      open: inv(r.open),
      high: inv(r.low),
      low: inv(r.high),
      close: inv(r.close),
    }))
    const statesUp = rowsUp.map((r, i) =>
      i === n - 1
        ? makeState(r.close, 100.09, 98.5, inv(98.5), 0.002, 0.01)
        : makeState(r.close, 100, 99.5, inv(99.5), 0.001, 0.005),
    )
    const statesDn = rowsDn.map((r, i) =>
      i === n - 1
        ? makeState(r.close, inv(100.09), 98.5, inv(98.5), -0.002, -0.01)
        : makeState(r.close, 100, 99.5, inv(99.5), -0.001, -0.005),
    )
    const macroUp = rowsUp.map(() => ({ anchor: 100, slope: 0.004, windowRows: 42 }))
    const macroDn = rowsDn.map(() => ({ anchor: 100, slope: -0.004, windowRows: 42 }))
    const fp = rowsUp.map(() => ({ deltaUpper: 108, deltaLower: inv(108) }))

    const sigUp = detectStrategySignalAt({
      strategyId: 'vol-breakout',
      index: n - 1,
      rows: rowsUp,
      marketStates: statesUp,
      formulaPath: fp,
      macroPath: macroUp,
    })
    const sigDn = detectStrategySignalAt({
      strategyId: 'vol-breakout',
      index: n - 1,
      rows: rowsDn,
      marketStates: statesDn,
      formulaPath: fp,
      macroPath: macroDn,
    })
    expect(sigUp?.leg).toBe('vol-breakout')
    expect(sigUp?.side).toBe('buy')
    expect(sigDn?.leg).toBe('vol-breakout')
    expect(sigDn?.side).toBe('sell')
    expect(sigUp.stopPrice).toBeLessThan(sigUp.signalClose)
    expect(sigDn.stopPrice).toBeGreaterThan(sigDn.signalClose)
    expect(Math.abs(sigDn.stopPrice - inv(sigUp.stopPrice)) / inv(sigUp.stopPrice)).toBeLessThan(5e-5)
    expect(sigUp.displayTarget).toBeGreaterThan(sigUp.signalClose)
    expect(sigDn.displayTarget).toBeLessThan(sigDn.signalClose)

    // checkAlphaLpExit at exact costAnchor === macro.anchor boundary triggers breakout symmetrically
    const lpPos = { entryIndex: 10, lowerPrice: 96, upperPrice: inv(96), maxSessions: 20 }
    const exitUp = checkAlphaLpExit(
      lpPos,
      { date: '2026-01-20', close: 105 },
      { costAnchor: 100, costLow: 97, costHigh: inv(97) },
      { anchor: 100, slope: 0.01 },
      15,
    )
    const exitDn = checkAlphaLpExit(
      lpPos,
      { date: '2026-01-20', close: inv(105) },
      { costAnchor: 100, costLow: 97, costHigh: inv(97) },
      { anchor: 100, slope: -0.01 },
      15,
    )
    expect(exitUp.triggerBreakout).toBe(true)
    expect(exitDn.triggerBreakout).toBe(true)
    expect(exitUp.reason).toBe('破上轨切趋势')
    expect(exitDn.reason).toBe('破下轨切空头')
  })
})
