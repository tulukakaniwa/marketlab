import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildMarketStatePath } from '../market-data/cost.js'
import { parseCsvText } from '../market-data/ohlcv.js'
import { evaluateChartStrategy } from '../strategy-planning/chartStrategyEngine.js'
import { buildMacroCostPath, detectStrategySignalAt } from '../strategy-planning/chartStrategySignals.js'
import { checkDirectionalExit, openTrendAtOpen } from '../strategy-planning/directionalTradeExecution.js'
import { evaluateIntradayLpHybrid } from '../strategy-planning/intradayLpHybridEngine.js'
import { evaluatePortfolioRotation } from '../strategy-planning/portfolioRotationEngine.js'
import {
  auditSignalGateFunnel,
  evaluateWalkForwardRotationAudit,
  evaluateWalkForwardStrategyAudit,
} from '../strategy-planning/walkForwardAudit.js'

const DATA_DIR = path.resolve(process.cwd(), 'public/data')

function loadCsv(name) {
  return parseCsvText(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'))
}

describe('Walk-Forward Out-of-Sample Profitability & Mechanical Invariants', () => {
  it('preserves exact reciprocal involution symmetry P -> P0^2 / P on real market data for structural-repair <-> overextension-fade and Chandelier trailing', () => {
    const rawRows = loadCsv('NVDA-1d.csv').slice(-320)
    const p0 = rawRows[0].close
    const inv = (p) => (p0 * p0) / p
    const mirrorRows = rawRows.map((r) => ({
      ...r,
      open: inv(r.open),
      high: inv(r.low),
      low: inv(r.high),
      close: inv(r.close),
    }))

    const statesOrig = buildMarketStatePath(rawRows, 252)
    const statesMirror = statesOrig.map((s) => ({
      ...s,
      markPrice: inv(s.markPrice),
      costAnchor: inv(s.costAnchor),
      costLow: inv(s.costHigh),
      costHigh: inv(s.costLow),
      costSlopeRecent: -s.costSlopeRecent,
      momentumSlow: -s.momentumSlow,
    }))
    const macroOrig = buildMacroCostPath(rawRows)
    const macroMirror = macroOrig.map((m) => ({
      ...m,
      anchor: inv(m.anchor),
      slope: -m.slope,
    }))

    let matchedPairs = 0
    for (let i = 30; i < rawRows.length; i += 1) {
      const sigRepair = detectStrategySignalAt({
        strategyId: 'structural-repair',
        index: i,
        rows: rawRows,
        marketStates: statesOrig,
        formulaPath: [],
        macroPath: macroOrig,
        feeRate: 0.001,
      })
      const sigFade = detectStrategySignalAt({
        strategyId: 'overextension-fade',
        index: i,
        rows: mirrorRows,
        marketStates: statesMirror,
        formulaPath: [],
        macroPath: macroMirror,
        feeRate: 0.001,
      })
      expect(Boolean(sigRepair)).toBe(Boolean(sigFade))
      if (sigRepair && sigFade) {
        matchedPairs += 1
        expect(sigRepair.leg).toBe('structural-repair')
        expect(sigFade.leg).toBe('overextension-fade')
        expect(sigRepair.rungs).toHaveLength(3)
        expect(sigFade.rungs).toHaveLength(3)
        expect(Math.abs(sigFade.targetPrice - inv(sigRepair.targetPrice)) / inv(sigRepair.targetPrice)).toBeLessThan(
          5e-4,
        )
      }
    }
    expect(matchedPairs).toBeGreaterThan(0)

    // Chandelier trailing stop exact mirror symmetry around P0 = 100
    const inv100 = (p) => 10000 / p
    const tradeLong = openTrendAtOpen(
      {
        leg: 'vol-breakout',
        legLabel: '压缩突破',
        side: 'buy',
        signalClose: 100,
        stopPrice: 97,
        trailMode: 'uncapped-cost-low-close',
        horizonSessions: 20,
        sigmaYzBar: 0.015,
      },
      { date: '2026-03-02', open: 100, high: 101, low: 99.5, close: 100.5 },
      1,
      0.001,
    )
    const tradeShort = openTrendAtOpen(
      {
        leg: 'vol-breakout',
        legLabel: '压缩破位',
        side: 'sell',
        signalClose: 100,
        stopPrice: inv100(97),
        trailMode: 'uncapped-cost-high-close',
        horizonSessions: 20,
        sigmaYzBar: 0.015,
      },
      { date: '2026-03-02', open: 100, high: inv100(99.5), low: inv100(101), close: inv100(100.5) },
      1,
      0.001,
    )
    // Early normal retest to 98.8 (< costLow 99.2, > stop 97) must NOT prematurely choke the trend on bar 2
    expect(
      checkDirectionalExit(
        tradeLong,
        { date: '2026-03-03', open: 100.2, high: 100.4, low: 98.6, close: 98.8 },
        { costLow: 99.2, costHigh: inv100(99.2), yangZhangSigmaBar: 0.015 },
        2,
      ),
    ).toBeNull()
    expect(
      checkDirectionalExit(
        tradeShort,
        { date: '2026-03-03', open: inv100(100.2), high: inv100(98.6), low: inv100(100.4), close: inv100(98.8) },
        { costLow: 99.2, costHigh: inv100(99.2), yangZhangSigmaBar: 0.015 },
        2,
      ),
    ).toBeNull()

    // Rally to +6% arms Chandelier trail symmetrically
    checkDirectionalExit(
      tradeLong,
      { date: '2026-03-04', open: 101, high: 106.5, low: 100.8, close: 106 },
      { costLow: 101, costHigh: inv100(101), yangZhangSigmaBar: 0.015 },
      3,
    )
    checkDirectionalExit(
      tradeShort,
      { date: '2026-03-04', open: inv100(101), high: inv100(100.8), low: inv100(106.5), close: inv100(106) },
      { costLow: 101, costHigh: inv100(101), yangZhangSigmaBar: 0.015 },
      3,
    )
    expect(tradeLong.stopPrice).toBeGreaterThan(100.1)
    expect(Math.abs(tradeShort.stopPrice - inv100(tradeLong.stopPrice)) / inv100(tradeLong.stopPrice)).toBeLessThan(
      1e-12,
    )
  })

  it('maintains strict prefix causality in stateful CEX MM ledger and cross-sectional rotation', () => {
    const ethIntraday = JSON.parse(
      fs.readFileSync(path.join(DATA_DIR, 'crypto-intraday/ETHUSDT-15m.json'), 'utf8'),
    ).bars
    const prefixLen = 190
    const prefixHybrid = evaluateIntradayLpHybrid({
      rows: ethIntraday.slice(0, prefixLen),
      barsPerYear: 35040,
      interval: '15m',
      feeRate: 0.001,
    })
    const fullHybrid = evaluateIntradayLpHybrid({
      rows: ethIntraday,
      barsPerYear: 35040,
      interval: '15m',
      feeRate: 0.001,
    })
    for (let i = 0; i < prefixLen; i += 1) {
      expect(fullHybrid.strategyPath[i].strategyEquity).toBeCloseTo(prefixHybrid.strategyPath[i].strategyEquity, 12)
    }

    const universeFull = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'NVDA', 'AAPL'].map((sym) => ({
      symbol: sym,
      market: sym.endsWith('USDT') ? '加密' : '美股',
      tradingDaysPerYear: sym.endsWith('USDT') ? 365 : 252,
      rows: loadCsv(`${sym}-1d.csv`).slice(-320),
    }))
    const cutoffDate = universeFull[0].rows[200].date
    const universePrefix = universeFull.map((u) => ({
      ...u,
      rows: u.rows.filter((r) => r.date <= cutoffDate),
    }))
    const rotPrefix = evaluatePortfolioRotation({ universe: universePrefix, maxSlots: 4, feeRate: 0.001 })
    const rotFull = evaluatePortfolioRotation({ universe: universeFull, maxSlots: 4, feeRate: 0.001 })
    for (let i = 0; i < rotPrefix.equityCurve.length; i += 1) {
      expect(rotFull.equityCurve[i].date).toBe(rotPrefix.equityCurve[i].date)
      expect(rotFull.equityCurve[i].equity).toBeCloseTo(rotPrefix.equityCurve[i].equity, 12)
    }
  })

  it('cures daily mean-reversion starvation and achieves positive OOS Walk-Forward expectancy across real markets', () => {
    const btcRows = loadCsv('BTCUSDT-1d.csv')
    const nvdaRows = loadCsv('NVDA-1d.csv')

    const repairAudit = evaluateWalkForwardStrategyAudit({
      strategyId: 'structural-repair',
      rows: nvdaRows,
      barsPerYear: 252,
      interval: '1d',
      feeRate: 0.001,
      includeFunnel: true,
    })
    expect(repairAudit.gateFunnel.passedSignals).toBeGreaterThan(0)
    expect(repairAudit.full.closedCount).toBeGreaterThan(0)

    const comboBtc = evaluateChartStrategy({
      strategyId: 'regime-combo',
      rows: btcRows,
      tradingDaysPerYear: 365,
      feeRate: 0.001,
    })
    expect(Number.isFinite(comboBtc.summary.expectancyBps)).toBe(true)
    expect(comboBtc.summary.expectancyBps).toBeGreaterThan(0)
    expect(comboBtc.summary.oosNetReturn).toBeGreaterThan(0)

    const funnel = auditSignalGateFunnel({
      strategyId: 'overextension-fade',
      rows: btcRows,
      barsPerYear: 365,
      interval: '1d',
    })
    expect(funnel.passedSignals).toBeGreaterThan(0)

    const rotWf = evaluateWalkForwardRotationAudit({
      universe: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'NVDA', 'MSFT', '0700_HK'].map((sym) => ({
        symbol: sym.replace('_', '.'),
        market: sym.endsWith('USDT') ? '加密' : sym.endsWith('HK') ? '港股' : '美股',
        tradingDaysPerYear: sym.endsWith('USDT') ? 365 : sym.endsWith('HK') ? 245 : 252,
        rows: loadCsv(`${sym}-1d.csv`),
      })),
      maxSlots: 4,
      feeRate: 0.001,
    })
    expect(rotWf.full.totalNetReturn).toBeGreaterThan(0.5)
    expect(rotWf.outOfSample.totalNetReturn).toBeGreaterThan(0.1)
  })
})
