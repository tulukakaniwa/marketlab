import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildFormulaStudioState } from '../formula-research/formulaStudioQuery.js'
import { buildFormulaPath } from '../formula-research/path/formulaPath.js'
import { buildMarketStatePath } from '../market-data/cost.js'
import { analyzeIntradayMicrostructure } from '../market-data/intradayMicrostructure.js'
import { resolveBarsPerYear } from '../market-data/tdpy.js'
import { evaluateIntradayLpHybrid } from '../strategy-planning/intradayLpHybridEngine.js'
import {
  buildCausalSlotImpliedVolQuantiles,
  detectIntradayPinSniperSignalAt,
  detectSqueezeBreakoutSignalAt,
} from '../strategy-planning/intradayStrategySignals.js'
import { evaluatePortfolioRotation } from '../strategy-planning/portfolioRotationEngine.js'

const DATA_DIR = path.resolve(process.cwd(), 'public/data/crypto-intraday')

function loadIntradayManifestEntries() {
  const manifest = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'manifest.json'), 'utf8'))
  return Object.values(manifest.entries).map((entry) => {
    const payload = JSON.parse(fs.readFileSync(path.join(DATA_DIR, entry.file), 'utf8'))
    const sample = { symbol: entry.symbol, market: '加密', interval: entry.interval }
    const { barsPerYear } = resolveBarsPerYear({ sample, interval: entry.interval })
    return { ...entry, sample, barsPerYear, rows: payload.bars }
  })
}

function assertFiniteIfPresent(value, label) {
  if (value !== null && value !== undefined) {
    expect(Number.isFinite(value), `${label} should be finite`).toBe(true)
  }
}

describe('Tier 5 real static crypto-intraday data sweep (30 datasets)', () => {
  const datasets = loadIntradayManifestEntries()

  it('loads all 30 static crypto-intraday manifest entries', () => {
    expect(datasets.length).toBe(30)
  })

  it.each(datasets)(
    'sweeps $symbol $interval across microstructure, pin/breakout signals, lp-hybrid & formulaStudioState',
    (ds) => {
      const states = buildMarketStatePath(ds.rows, ds.barsPerYear)
      const formulaPath = buildFormulaPath(ds.rows, {
        barsPerYear: ds.barsPerYear,
        tradingDaysPerYear: ds.barsPerYear,
        interval: ds.interval,
      })
      const microRes = analyzeIntradayMicrostructure(ds.rows, {
        sample: ds.sample,
        interval: ds.interval,
        barsPerYear: ds.barsPerYear,
        marketStates: states,
      })
      expect(microRes.status).toBe('ready')
      expect(microRes.path.length).toBe(ds.rows.length)

      for (const m of microRes.path) {
        assertFiniteIfPresent(m.slotVolumeRatio, `${ds.symbol}:${ds.interval} slotVolumeRatio`)
        assertFiniteIfPresent(m.utc24hVwap, `${ds.symbol}:${ds.interval} utc24hVwap`)
        assertFiniteIfPresent(m.funding8hVwap, `${ds.symbol}:${ds.interval} funding8hVwap`)
        assertFiniteIfPresent(m.macroAnchor, `${ds.symbol}:${ds.interval} macroAnchor`)
      }

      const quantiles = buildCausalSlotImpliedVolQuantiles(ds.rows, states, microRes.path, ds.barsPerYear)
      expect(quantiles.length).toBe(ds.rows.length)

      // Exercise signal detectors across tail window and check structural invariants
      for (let i = Math.max(20, ds.rows.length - 40); i < ds.rows.length; i += 4) {
        const pin = detectIntradayPinSniperSignalAt({
          index: i,
          rows: ds.rows,
          states,
          formulaPath,
          microPath: microRes.path,
          barsPerYear: ds.barsPerYear,
          feeRate: 0.0006,
        })
        if (pin) {
          if (pin.side === 'buy') {
            expect(pin.stopPrice).toBeLessThan(pin.signalClose)
            expect(pin.targetPrice).toBeGreaterThan(pin.signalClose)
            expect(pin.rungs[2].limitPrice).toBeGreaterThan(pin.stopPrice)
          } else {
            expect(pin.stopPrice).toBeGreaterThan(pin.signalClose)
            expect(pin.targetPrice).toBeLessThan(pin.signalClose)
            expect(pin.rungs[2].limitPrice).toBeLessThan(pin.stopPrice)
          }
          expect(pin.rungs.length).toBe(3)
        }

        const brk = detectSqueezeBreakoutSignalAt({
          index: i,
          rows: ds.rows,
          states,
          formulaPath,
          microPath: microRes.path,
          slotImpliedVolQuantiles: quantiles,
          barsPerYear: ds.barsPerYear,
          feeRate: 0.0006,
        })
        if (brk) {
          if (brk.side === 'buy') expect(brk.stopPrice).toBeLessThan(brk.signalClose)
          else expect(brk.stopPrice).toBeGreaterThan(brk.signalClose)
          expect(brk.feeBarrier.passed).toBe(true)
        }
      }

      const lpRes = evaluateIntradayLpHybrid({
        rows: ds.rows,
        microstructure: microRes.path,
        states,
        resolvedFormulas: formulaPath,
        barsPerYear: ds.barsPerYear,
        interval: ds.interval,
        feeRate: 0.001,
      })
      expect(lpRes.strategyPath.length).toBe(ds.rows.length)
      expect(Number.isFinite(lpRes.realizedEquity) && lpRes.realizedEquity > 0).toBe(true)
      for (const pt of lpRes.strategyPath) {
        expect(Number.isFinite(pt.strategyEquity) && pt.strategyEquity > 0).toBe(true)
      }

      const studio = buildFormulaStudioState({
        rows: ds.rows,
        barsPerYear: ds.barsPerYear,
        interval: ds.interval,
        sample: ds.sample,
        cursor: ds.rows.length - 1,
      })
      expect(studio.status).toBe('ready')
      expect(studio.playbackFrames.length).toBe(ds.rows.length)
      expect(Number.isFinite(studio.baseline.bandLower)).toBe(true)
      expect(Number.isFinite(studio.baseline.bandUpper)).toBe(true)
      expect(studio.baseline.bandUpper).toBeGreaterThan(studio.baseline.bandLower)
    },
  )

  it.each(['15m', '1h'])(
    'compares Woodbury vs non-Woodbury rotation across %s crypto universe on 3/5/8 slots',
    (interval) => {
      const universe = datasets
        .filter((d) => d.interval === interval)
        .map((d) => ({
          symbol: d.symbol,
          market: '加密',
          interval: d.interval,
          barsPerYear: d.barsPerYear,
          rows: d.rows,
        }))
      expect(universe.length).toBe(12)

      for (const maxSlots of [3, 5, 8]) {
        const withWoodbury = evaluatePortfolioRotation({
          universe,
          maxSlots,
          maxSlotWeight: 0.28,
          feeRate: 0.001,
          useWoodburyFactorRisk: true,
        })
        const withoutWoodbury = evaluatePortfolioRotation({
          universe,
          maxSlots,
          maxSlotWeight: 0.28,
          feeRate: 0.001,
          useWoodburyFactorRisk: false,
        })

        expect(withWoodbury.status).toBe('ready')
        expect(withoutWoodbury.status).toBe('ready')
        expect(withWoodbury.woodburyDiagnostics?.status).toBe('ready')
        expect(withWoodbury.woodburyDiagnostics?.enabled).toBe(true)
        expect(withWoodbury.woodburyDiagnostics?.crashFrameCount).toBeGreaterThanOrEqual(0)
        expect(Object.keys(withWoodbury.woodburyDiagnostics?.tailBetaMap ?? {})).toHaveLength(12)
        expect(withoutWoodbury.woodburyDiagnostics?.enabled).toBe(false)
        expect(withWoodbury.summary.avgUtilization).toBeGreaterThanOrEqual(0)
        expect(withWoodbury.summary.avgUtilization).toBeLessThanOrEqual(1)

        for (const pt of withWoodbury.equityCurve) {
          expect(Number.isFinite(pt.equity) && pt.equity > 0).toBe(true)
          expect(pt.activeSlots).toBeLessThanOrEqual(maxSlots)
        }
        for (const tr of withWoodbury.recentTrades) {
          expect(Number.isFinite(tr.rawNetReturn)).toBe(true)
          expect(Number.isFinite(tr.portfolioContribution)).toBe(true)
          expect(tr.slotWeight).toBeGreaterThan(0)
          expect(tr.slotWeight).toBeLessThanOrEqual(0.28 + 1e-9)
        }
      }
    },
  )
})
