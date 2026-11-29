import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertFinite,
  createIsolatedPinia,
  repoPath,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import { buildMockImpactOverlayNodes, generateCryptoUniverse, generateIntradayOhlcv } from '../helpers/e2eFixtures.mjs'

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
    pattern: 'mean-reverting',
  })
  let prev = 65_000
  return rows.map((r, i) => {
    const mod = i % 96
    let close
    let lowMult = 0.9985
    const highMult = 1.0015
    let vol
    if (mod < 32) {
      // Asia 00:00-08:00: tight squeeze
      close = 65_000 * (1 + 0.001 * Math.sin(i * 0.5))
      vol = 60
    } else if (mod >= 52 && mod < 68) {
      // EU-US overlap 13:00-17:00: breakout wave
      close = prev * (mod === 52 ? 1.022 : 1.004)
      vol = mod === 52 ? 360 : 210
    } else if (mod >= 68 && mod < 84) {
      // US session 17:00-21:00: pin & mean reversion
      close = prev * (mod === 70 ? 0.962 : 1.003)
      lowMult = mod === 70 ? 0.966 : mod === 71 ? 0.988 : 0.997
      vol = mod === 70 ? 310 : 140
    } else {
      // Post-settlement 8h LP carry
      close = prev * (1 + 0.0012 * Math.sin(i * 0.4))
      vol = 150
    }
    const open = prev
    const high = Number((Math.max(open, close) * highMult).toFixed(2))
    const low = Number((Math.min(open, close) * lowMult).toFixed(2))
    const roundedClose = Number(close.toFixed(2))
    prev = roundedClose
    return { ...r, open, high, low, close: roundedClose, volume: vol, amount: Number((roundedClose * vol).toFixed(2)) }
  })
}

describe('Tier 4: Real-World Multi-Feature Application Scenarios', () => {
  it('S1: BTCUSDT 15m full intraday lifecycle (Asia squeeze -> EU-US breakout -> US pin -> 8h LP carry)', async () => {
    const tdpyMod = await requireRepoModule('src/domain/market-data/tdpy.js')
    const resolveBarsPerYear = requireExport(tdpyMod, 'resolveBarsPerYear')
    const costMod = await requireRepoModule('src/domain/market-data/cost.js')
    const pathMod = await requireRepoModule('src/domain/formula-research/path/formulaPath.js')
    const microMod = await requireRepoModule('src/domain/market-data/intradayMicrostructure.js')
    const analyzeIntradayMicrostructure = requireExport(microMod, 'analyzeIntradayMicrostructure')
    const engineMod = await requireRepoModule('src/domain/strategy-planning/chartStrategyEngine.js')

    const rows = buildMultiSessionBtc15m(192)
    const { barsPerYear } = resolveBarsPerYear({ sample: { market: '加密', symbol: 'BTCUSDT' }, interval: '15m' })
    expect(barsPerYear).toBe(35040)

    const states = costMod.buildMarketStatePath(rows, barsPerYear)
    const fPath = pathMod.buildFormulaPath(rows, { tradingDaysPerYear: barsPerYear, interval: '15m' })
    const microRes = analyzeIntradayMicrostructure(rows, { interval: '15m', tradingDaysPerYear: 365 })
    expect(microRes.status).toBe('ready')
    const micro = microRes.path

    expect(states.length).toBe(rows.length)
    expect(fPath.length).toBe(rows.length)
    expect(micro.length).toBe(rows.length)

    // Verify dual VWAP reset boundaries: bar 96 is 00:00 UTC next day; bar 32 is 08:00 UTC
    expect(micro[96].utc24hVwap).toBeCloseTo((rows[96].high + rows[96].low + rows[96].close) / 3, 2)
    expect(micro[32].funding8hVwap).toBeCloseTo((rows[32].high + rows[32].low + rows[32].close) / 3, 2)

    const sessions = new Set(micro.map((m) => m.sessionId))
    expect(sessions.has('asia')).toBe(true)
    expect(sessions.has('europe')).toBe(true)
    expect(sessions.has('us')).toBe(true)

    for (const strategyId of ['intraday-pin-sniper', 'session-squeeze-breakout', 'intraday-lp-hybrid']) {
      const report = engineMod.evaluateChartStrategy({
        strategyId,
        rows,
        costPath: costMod.buildCostPath(rows, null, barsPerYear),
        formulaPath: fPath,
        marketStates: states,
        tradingDaysPerYear: barsPerYear,
        feeRate: 0.0006,
      })
      expect(report.active).toBe(true)
      expect(report.strategyId).toBe(strategyId)
      expect(report.strategyPath.length).toBe(rows.length)
      expect(report.trades.length + (report.activePosition ? 1 : 0) > 0 || report.latestSignal !== null).toBe(true)
      if (strategyId === 'intraday-lp-hybrid') {
        expect(report.strategyPath.some((p) => p.mode === 'lp-carry')).toBe(true)
      }
    }
  })

  it('S2: ETHUSDT 5m liquidation cascade + LP/Gamma wall resonance + sqrt(P) Maker recovery to q=0.68', async () => {
    const tdpyMod = await requireRepoModule('src/domain/market-data/tdpy.js')
    const resolveBarsPerYear = requireExport(tdpyMod, 'resolveBarsPerYear')
    const optionsMod = await requireRepoModule('src/domain/formulas/options.js')
    const opsMod = await requireRepoModule('src/domain/formulas/deltaBandOperators.js')
    const computeBleed = requireExport(opsMod, 'getDeltaBandCurvatureBleed')
    const shortHoldMod = await requireRepoModule('src/domain/formulas/shortHold.js')
    const resMod = await requireRepoModule('src/domain/strategy-planning/intradayResonance.js')
    const analyzeIntradayResonance = requireExport(resMod, 'analyzeIntradayResonance')
    const ladderMod = await requireRepoModule('src/domain/strategy-planning/makerLadderExecution.js')
    const diagMod = await requireRepoModule('src/domain/strategy-planning/orderLadderDiagnostics.js')
    const causalMod = await requireRepoModule('src/domain/market-model/causalModel.js')

    const { barsPerYear } = resolveBarsPerYear({ sample: { market: '加密', symbol: 'ETHUSDT' }, interval: '5m' })
    expect(barsPerYear).toBe(105120)

    const { rows } = generateIntradayOhlcv({
      symbol: 'ETHUSDT',
      intervalMinutes: 5,
      count: 160,
      basePrice: 2800,
      pattern: 'pin-sniper',
    })
    const obsIdx = rows.length - 15
    const pinBar = rows[obsIdx]
    const causalState = causalMod.buildCausalModelSnapshot({
      rows,
      tradingDaysPerYear: barsPerYear,
      observationIndex: obsIdx,
    }).state
    expect(causalState.status).toBe('ready')

    const bands = optionsMod.getDeltaBands({
      entryPrice: pinBar.close,
      formulaHorizonSessions: 24,
      iv: 0.78,
      deltaSlope: 0.5,
      tradingDaysPerYear: barsPerYear,
    })
    const bleed = computeBleed({
      price: pinBar.close,
      cost: bands.long.cost,
      ratio: bands.longRatio,
      barVol: 0.78 / Math.sqrt(barsPerYear),
    })
    expect(bleed?.status).toBe('ok')
    expect(bleed.bleedPerBar).toBeGreaterThan(0)

    const impact = buildMockImpactOverlayNodes({ targetPrice: bands.long.low, availableAt: rows[0].date })
    const resonance = analyzeIntradayResonance({
      currentPrice: pinBar.close,
      deltaLow: bands.long.low,
      deltaHigh: bands.long.high,
      impactOverlay: impact,
      tolerancePct: 0.015,
    })
    expect(resonance.hasResonance).toBe(true)
    expect(resonance.resonanceStrength).toBeGreaterThan(0)
    expect(resonance.oddsBoost).toBeGreaterThan(1)

    const rungs = ladderMod.deriveSqrtPriceLadderRungs({
      signalClose: pinBar.close,
      floorPrice: bands.long.low * 0.97,
      atr: 0.015,
    })
    const targetPrice = pinBar.close + 0.68 * (2800 - pinBar.close)
    const diag = diagMod.evaluateOrderLadderDiagnostics({
      orders: rungs.map((r) => ({
        role: `rung-${r.level}`,
        side: 'buy',
        price: r.limitPrice,
        notional: 2000 * r.weight,
        amount: (2000 * r.weight) / r.limitPrice,
        stopPrice: bands.long.low * 0.94,
        targetPrice,
      })),
      side: 'buy',
      markPrice: causalState.markPrice,
      addToPrice: rungs[2].limitPrice,
      stopPrice: bands.long.low * 0.94,
      targetPrice,
      horizonSessions: 24,
      causalState,
    })
    expect(diag.status).toBe('ready')

    const horizon = shortHoldMod.deriveRecoveryHorizon({
      cycleStartPrice: pinBar.close,
      anchorPrice: 2800,
      targetPrice,
      halfLifeSessions: 10,
      side: 'long',
    })
    expect(horizon.eligible).toBe(true)
    expect(horizon.modelHorizonSessions).toBe(Math.ceil(10 * Math.log2(1 / (1 - 0.68))))
  })

  it('S3: SOLUSDT 1h Binance API outage -> public/data/ static fallback -> labStore full pipeline', async () => {
    const { useLabStore } = await requireRepoModule('src/stores/labStore.js')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const str = String(url)
        if (str.includes('binance.vision') || str.includes('binance.com')) {
          throw new Error('503 Upstream Timeout')
        }
        if (str.includes('crypto-intraday/')) {
          const rel = str.slice(str.indexOf('data/crypto-intraday/'))
          return new Response(readFileSync(repoPath(`public/${rel}`), 'utf8'), { status: 200 })
        }
        return new Response('', { status: 404 })
      }),
    )

    createIsolatedPinia()
    const store = useLabStore()
    expect(typeof store.loadCustomCryptoPair).toBe('function')
    await store.loadCustomCryptoPair('SOLUSDT', '1h')

    expect(store.cryptoFeedState?.mode).toBe('fallback')
    expect(store.effectiveBarsPerYear).toBe(8760)
    expect(store.activeRows.length).toBeGreaterThan(20)
    assertFinite(store.market?.markPrice, 'SOLUSDT fallback markPrice')
    expect(store.formulaPath.length).toBe(store.activeRows.length)

    store.setChartStrategy('intraday-pin-sniper')
    expect(store.chartStrategy.strategyId).toBe('intraday-pin-sniper')
    expect(store.chartStrategy.active).toBe(true)
  })

  it('S4: 12-coin crypto 15m/1h intraday cross-sectional cash-recycling rotation', async () => {
    const rotMod = await requireRepoModule('src/domain/strategy-planning/portfolioRotationEngine.js')
    const universe = generateCryptoUniverse({ intervalMinutes: 15, count: 160 })
    expect(universe.length).toBe(12)

    const result = rotMod.evaluatePortfolioRotation({
      universe,
      maxSlots: 5,
      riskBudgetPerSlot: 0.035,
      maxSlotWeight: 0.24,
      feeRate: 0.001,
      useMakerLadder: true,
    })
    expect(result.status).toBe('ready')
    expect(result.summary.closedCount).toBeGreaterThan(0)
    expect((result.trades ?? result.recentTrades).length).toBeGreaterThan(0)
    expect(result.attribution.length).toBe(12)
    expect(result.equityCurve.length).toBeGreaterThan(50)
    expect(result.summary.avgUtilization).toBeGreaterThanOrEqual(0)
    expect(result.summary.avgUtilization).toBeLessThanOrEqual(1)
    for (const pt of result.equityCurve) {
      expect(pt.equity).toBeGreaterThan(0)
      expect(pt.activeSlots).toBeLessThanOrEqual(5)
    }
  })

  it('S5: multi-market legacy regression (600519 CN, 0700.HK HK, AAPL US daily + intraday barsPerYear)', async () => {
    const ohlcvMod = await requireRepoModule('src/domain/market-data/ohlcv.js')
    const tdpyMod = await requireRepoModule('src/domain/market-data/tdpy.js')
    const resolveBarsPerYear = requireExport(tdpyMod, 'resolveBarsPerYear')
    const costMod = await requireRepoModule('src/domain/market-data/cost.js')
    const pathMod = await requireRepoModule('src/domain/formula-research/path/formulaPath.js')
    const engineMod = await requireRepoModule('src/domain/strategy-planning/chartStrategyEngine.js')

    const assets = [
      { file: 'public/data/600519-1d.csv', sample: { symbol: '600519', market: 'A股' }, daily: 242, m15: 3872 },
      { file: 'public/data/0700_HK-1d.csv', sample: { symbol: '0700.HK', market: '港股' }, daily: 242, m15: 5324 },
      { file: 'public/data/AAPL-1d.csv', sample: { symbol: 'AAPL', market: '美股' }, daily: 252, m15: 6552 },
    ]
    for (const item of assets) {
      const csv = readFileSync(repoPath(item.file), 'utf8')
      const rows = ohlcvMod.parseCsvText(csv).slice(-120)
      expect(rows.length).toBeGreaterThanOrEqual(60)
      expect(rows[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/)

      const dMeta = resolveBarsPerYear({ sample: item.sample, interval: '1d' })
      const m15Meta = resolveBarsPerYear({ sample: item.sample, interval: '15m' })
      expect(dMeta.barsPerYear).toBe(item.daily)
      expect(m15Meta.barsPerYear).toBe(item.m15)

      const states = costMod.buildMarketStatePath(rows, dMeta.barsPerYear)
      const fPath = pathMod.buildFormulaPath(rows, { tradingDaysPerYear: dMeta.barsPerYear })
      const strat = engineMod.evaluateChartStrategy({
        strategyId: 'vol-breakout',
        rows,
        marketStates: states,
        formulaPath: fPath,
        tradingDaysPerYear: dMeta.barsPerYear,
      })
      expect(strat.status).toBe('ready')
    }
  })

  it('S6: real-path FormulaStudioQuery bar-by-bar replay, AR(1) q=0.68 vs q->1, delta tuning & reset', async () => {
    const ohlcvMod = await requireRepoModule('src/domain/market-data/ohlcv.js')
    const studioMod = await requireRepoModule(
      'src/domain/formula-research/formulaStudioQuery.js',
      'M5 Formula Studio query',
    )
    const buildStudioState = requireExport(studioMod, 'buildFormulaStudioState')

    const csv = readFileSync(repoPath('public/data/BTCUSDT-1d.csv'), 'utf8')
    const rows = ohlcvMod.parseCsvText(csv).slice(-150)
    const barsPerYear = 365

    const baseFrame = buildStudioState({
      rows,
      tradingDaysPerYear: barsPerYear,
      cursor: rows.length - 20,
      targetQuantile: 0.68,
    })
    const steppedFrame = buildStudioState({
      rows,
      tradingDaysPerYear: barsPerYear,
      cursor: rows.length - 5,
      targetQuantile: 0.68,
    })
    const asymptoteCompare = buildStudioState({
      rows,
      tradingDaysPerYear: barsPerYear,
      cursor: rows.length - 20,
      targetQuantile: 0.9999,
    })
    const tunedFrame = buildStudioState({
      rows,
      tradingDaysPerYear: barsPerYear,
      cursor: rows.length - 20,
      targetQuantile: 0.68,
      ivDelta: 0.2,
      slopeDelta: 0.1,
    })

    expect(baseFrame.surface3d?.grid?.length).toBeGreaterThan(0)
    expect(baseFrame.surface3d?.deltaBand?.long?.high).toBeGreaterThan(baseFrame.surface3d?.deltaBand?.long?.low)
    expect(baseFrame.playbackFrames.length).toBe(rows.length)
    expect(steppedFrame.activeBarIndex).toBe(rows.length - 5)
    expect(asymptoteCompare.baseline.horizonBars).toBeGreaterThan(baseFrame.baseline.horizonBars)
    expect(tunedFrame.baseline.bandUpper).toBeGreaterThan(baseFrame.baseline.bandUpper)

    const resetFrame = buildStudioState({
      rows,
      tradingDaysPerYear: barsPerYear,
      cursor: rows.length - 20,
      targetQuantile: 0.68,
      ivDelta: 0,
      slopeDelta: 0,
    })
    expect(resetFrame.baseline.bandUpper).toBeCloseTo(baseFrame.baseline.bandUpper, 8)
    expect(resetFrame.baseline.bandLower).toBeCloseTo(baseFrame.baseline.bandLower, 8)
    expect(resetFrame.baseline.markPrice).toBeCloseTo(baseFrame.baseline.markPrice, 8)
  })
})
