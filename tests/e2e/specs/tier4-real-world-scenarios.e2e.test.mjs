import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertFinite,
  createIsolatedPinia,
  describeMilestone,
  probeM4StudioReady,
  repoPath,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  generateCrashCorrelatedUniverse,
  generateCryptoUniverse,
  generateIntradayOhlcv,
} from '../helpers/e2eFixtures.mjs'

const INV_STATE = 'src/domain/market-data/invariantMarketState.js'
const YZ_VOL = 'src/domain/market-data/yangZhangVolatility.js'
const EXP_BANDS = 'src/domain/formulas/exponentialDeltaBands.js'
const OU_BARRIER = 'src/domain/formulas/ouBarrierPassage.js'
const COND_LADDER = 'src/domain/strategy-planning/conditionalLadderOptimizer.js'
const TAIL_WOODBURY = 'src/domain/formulas/tailWoodburyPrecision.js'
const FORMULA_PRD = 'src/domain/formula-research/formulaPrdCatalog.js'
const M1_M2 = [INV_STATE, YZ_VOL, EXP_BANDS, OU_BARRIER, COND_LADDER, TAIL_WOODBURY, FORMULA_PRD]
const m4Ready = await probeM4StudioReady()
const M4_CONTRACTS = [{ dirWithModules: 'src/infrastructure/webgl' }, FORMULA_PRD, { ready: m4Ready }]

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function buildMultiSessionBtc15m(count = 192) {
  const { rows } = generateIntradayOhlcv({
    symbol: 'BTCUSDT',
    intervalMinutes: 15,
    count,
    startIso: '2026-03-10T00:00:00.000Z',
    basePrice: 65_000,
  })
  let prev = 65_000
  return rows.map((r, i) => {
    const mod = i % 96
    let close
    let lowMult = 0.9985
    let highMult = 1.0015
    let vol = 150
    if (mod < 32) {
      close = 65_000 * (1 + 0.001 * Math.sin(i * 0.5))
      vol = 60
    } else if (mod >= 52 && mod < 68) {
      close = prev * (mod === 52 ? 1.022 : 1.004)
      vol = mod === 52 ? 360 : 210
    } else if (mod >= 68 && mod < 84) {
      close = prev * (mod === 70 ? 0.962 : 1.003)
      lowMult = mod === 70 ? 0.966 : 0.997
      highMult = mod === 72 ? 1.032 : 1.0015
      vol = mod === 70 ? 310 : 140
    } else {
      close = prev * (1 + 0.0012 * Math.sin(i * 0.4))
    }
    const open = prev
    const rounded = Number(close.toFixed(2))
    prev = rounded
    return {
      ...r,
      open,
      high: Number((Math.max(open, rounded) * highMult).toFixed(2)),
      low: Number((Math.min(open, rounded) * lowMult).toFixed(2)),
      close: rounded,
      volume: vol,
      amount: Number((rounded * vol).toFixed(2)),
    }
  })
}

describe('Tier 4 — Baseline Multi-Market Historical Dataset Smoke', () => {
  it('S0: parses CN/HK/US daily CSV fixtures and verifies legacy daily barsPerYear scales', async () => {
    const ohlcvMod = await requireRepoModule('src/domain/market-data/ohlcv.js', 'S0')
    const tdpyMod = await requireRepoModule('src/domain/market-data/tdpy.js', 'S0')
    for (const [file, symbol, market, daily] of [
      ['public/data/600519-1d.csv', '600519', 'A股', 242],
      ['public/data/0700_HK-1d.csv', '0700.HK', '港股', 242],
      ['public/data/AAPL-1d.csv', 'AAPL', '美股', 252],
    ]) {
      const rows = ohlcvMod.parseCsvText(readFileSync(repoPath(file), 'utf8')).slice(-120)
      expect(rows.length).toBeGreaterThanOrEqual(60)
      expect(tdpyMod.resolveBarsPerYear({ sample: { symbol, market }, interval: '1d' }).barsPerYear).toBe(daily)
    }
  })
})

describeMilestone('M1+M2', 'Tier 4 — Real-World v2 Application Scenarios (S1-S4)', M1_M2, () => {
  it('S1: BTCUSDT 15m multi-session lifecycle with invariant state, YZ vol, exponential bands & CEX Perp MM', async () => {
    const costMod = await requireRepoModule('src/domain/market-data/cost.js', 'S1')
    const microMod = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js', 'S1')
    const engineMod = await requireRepoModule('src/domain/strategy-planning/chartStrategyEngine.js', 'S1')
    const rows = buildMultiSessionBtc15m(192)
    const states = costMod.buildMarketStatePath(rows, 35040)
    expect(states.at(-1).windowSpec?.mode).toBe('turnover-ewma-invariant')
    assertFinite(states.at(-1).yangZhangAnnualVol, 'S1.yangZhangAnnualVol')
    const micro = microMod.analyzeIntradayMicrostructure(rows, { interval: '15m', tradingDaysPerYear: 365 })
    expect(micro.status).toBe('ready')
    for (const strategyId of ['intraday-pin-sniper', 'session-squeeze-breakout', 'intraday-lp-hybrid']) {
      const report = engineMod.evaluateChartStrategy({
        strategyId,
        rows,
        marketStates: states,
        tradingDaysPerYear: 35040,
        feeRate: 0.0006,
        ledgerMode: 'cex-perp-mm',
      })
      expect(report.active).toBe(true)
      expect(report.strategyPath.length).toBe(rows.length)
    }
  })

  it('S2: 12-coin portfolio rotation under flash-crash tail correlation (Woodbury penalty + bidirectional)', async () => {
    const rotMod = await requireRepoModule('src/domain/strategy-planning/portfolioRotationEngine.js', 'S2')
    const solveTail = requireExport(
      await requireRepoModule(TAIL_WOODBURY, 'S2'),
      'solveTailAwareWoodburyPrecision',
      'S2',
    )
    const crash = generateCrashCorrelatedUniverse()
    const tail = solveTail(crash)
    expect(tail.crashFrameCount).toBeGreaterThanOrEqual(3)
    expect(tail.penaltyAppliedSymbols.length).toBeGreaterThan(0)
    const result = rotMod.evaluatePortfolioRotation({
      universe: generateCryptoUniverse({ intervalMinutes: 15, count: 160 }),
      maxSlots: 5,
      riskBudgetPerSlot: 0.035,
      maxSlotWeight: 0.24,
      feeRate: 0.001,
      useMakerLadder: true,
    })
    expect(result.status).toBe('ready')
    expect(result.woodburyDiagnostics).toBeDefined()
    expect(result.attribution.length).toBe(12)
  })

  it('S3: CN/HK/US daily regression with left-truncation invariance & v2 chartStrategyEngine', async () => {
    const ohlcvMod = await requireRepoModule('src/domain/market-data/ohlcv.js', 'S3')
    const invMod = await requireRepoModule(INV_STATE, 'S3')
    const engineMod = await requireRepoModule('src/domain/strategy-planning/chartStrategyEngine.js', 'S3')
    for (const [file, bpy] of [
      ['public/data/600519-1d.csv', 242],
      ['public/data/0700_HK-1d.csv', 242],
      ['public/data/AAPL-1d.csv', 252],
    ]) {
      const fullRows = ohlcvMod.parseCsvText(readFileSync(repoPath(file), 'utf8'))
      if (fullRows.length >= 600) {
        const sFull = invMod.buildInvariantMarketStatePath(fullRows, bpy).at(-1)
        const s500 = invMod.buildInvariantMarketStatePath(fullRows.slice(-500), bpy).at(-1)
        expect(Math.abs(s500.costAnchor - sFull.costAnchor) / sFull.costAnchor).toBeLessThan(1e-4)
      }
      const strat = engineMod.evaluateChartStrategy({
        strategyId: 'vol-breakout',
        rows: fullRows.slice(-120),
        tradingDaysPerYear: bpy,
      })
      expect(strat.status).toBe('ready')
    }
  })

  it('S4: SOLUSDT 1h Binance outage fallback -> labStore v2 pipeline -> Formula PRD evaluation', async () => {
    const { useLabStore } = await requireRepoModule('src/stores/labStore.js', 'S4')
    const prdMod = await requireRepoModule(FORMULA_PRD, 'S4')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const str = String(url)
        if (str.includes('binance.vision') || str.includes('binance.com')) throw new Error('503 Timeout')
        if (str.includes('crypto-intraday/'))
          return new Response(
            readFileSync(repoPath(`public/${str.slice(str.indexOf('data/crypto-intraday/'))}`), 'utf8'),
            { status: 200 },
          )
        return new Response('', { status: 404 })
      }),
    )
    createIsolatedPinia()
    const store = useLabStore()
    await store.loadCustomCryptoPair('SOLUSDT', '1h')
    expect(store.cryptoFeedState?.mode).toBe('fallback')
    const allPrd = prdMod.evaluateAllFormulaPrds({
      markPrice: store.market.markPrice,
      anchorPrice: store.market.costAnchor,
      iv: store.market.annualVol,
      kappaP: 0.08,
      fundingRate: 0,
      ledgerMode: 'cex-perp-mm',
    })
    expect(Object.keys(allPrd).length).toBeGreaterThanOrEqual(8)
  })
})

describeMilestone('M4', 'Tier 4 — Formula Studio Real-Path 3-Scene Replay (S5)', M4_CONTRACTS, () => {
  it('S5: replays BTCUSDT across tactical-ballistics, spacetime-surface, ou-barrier-wave with PRD tuning & reset', async () => {
    const ohlcvMod = await requireRepoModule('src/domain/market-data/ohlcv.js', 'S5')
    const buildStudio = await requireRepoModule('src/domain/formula-research/formulaStudioQuery.js', 'S5')
    const rows = ohlcvMod.parseCsvText(readFileSync(repoPath('public/data/BTCUSDT-1d.csv'), 'utf8')).slice(-150)
    const base = buildStudio.buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 365,
      cursor: rows.length - 10,
      sceneId: 'spacetime-surface',
    })
    const ballistics = buildStudio.buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 365,
      cursor: rows.length - 10,
      sceneId: 'tactical-ballistics',
    })
    const wave = buildStudio.buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 365,
      cursor: rows.length - 10,
      sceneId: 'ou-barrier-wave',
    })
    expect(base.surface3d?.grid?.length).toBeGreaterThan(0)
    expect(ballistics.surface3d?.grid?.length).toBeGreaterThan(0)
    expect(wave.surface3d?.grid?.length).toBeGreaterThan(0)
    const tuned = buildStudio.buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 365,
      cursor: rows.length - 10,
      sceneId: 'spacetime-surface',
      ivDelta: 0.2,
    })
    const reset = buildStudio.buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 365,
      cursor: rows.length - 10,
      sceneId: 'spacetime-surface',
      ivDelta: 0,
    })
    expect(tuned.baseline.bandUpper).toBeGreaterThan(base.baseline.bandUpper)
    expect(reset.baseline.bandUpper).toBeCloseTo(base.baseline.bandUpper, 8)
  })
})
