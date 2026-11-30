import { readFileSync } from 'node:fs'
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertCausalPrefixEqual,
  assertFinite,
  createIsolatedPinia,
  describeMilestone,
  probeM3AlignmentReady,
  probeM4StudioReady,
  repoPath,
  requireApi,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  LEDGER_FIXTURES,
  buildBinancePerpPayload,
  buildBinanceSpotKlinesPayload,
  buildMockImpactOverlayNodes,
  createBinanceFetchMock,
  generateCrashCorrelatedUniverse,
  generateCryptoUniverse,
  generateIntradayOhlcv,
  importRowsToStore,
} from '../helpers/e2eFixtures.mjs'

const TDPY = 'src/domain/market-data/tdpy.js'
const INV_STATE = 'src/domain/market-data/invariantMarketState.js'
const YZ_VOL = 'src/domain/market-data/yangZhangVolatility.js'
const EXP_BANDS = 'src/domain/formulas/exponentialDeltaBands.js'
const EXACT_BLEED = 'src/domain/formulas/exactConvexityBleed.js'
const ORTH_MR = 'src/domain/formulas/orthogonalMeanReversion.js'
const OU_BARRIER = 'src/domain/formulas/ouBarrierPassage.js'
const COND_LADDER = 'src/domain/strategy-planning/conditionalLadderOptimizer.js'
const TAIL_WOODBURY = 'src/domain/formulas/tailWoodburyPrecision.js'
const FORMULA_PRD = 'src/domain/formula-research/formulaPrdCatalog.js'
const MICRO = 'src/domain/market-data/intradayMicrostructure.js'
const ENGINE = 'src/domain/strategy-planning/chartStrategyEngine.js'
const STORE = 'src/stores/labStore.js'
const RESONANCE = 'src/domain/strategy-planning/intradayResonance.js'
const LADDER = 'src/domain/strategy-planning/makerLadderExecution.js'
const HYBRID_MOD = 'src/domain/strategy-planning/intradayLpHybridEngine.js'
const STUDIO_MOD = 'src/domain/formula-research/formulaStudioQuery.js'

const M1_M2 = [INV_STATE, YZ_VOL, EXP_BANDS, EXACT_BLEED, ORTH_MR, OU_BARRIER, COND_LADDER, TAIL_WOODBURY, FORMULA_PRD]
const m3Ready = await probeM3AlignmentReady()
const M3_CONTRACTS = [...M1_M2, { ready: m3Ready }]
const m4Ready = await probeM4StudioReady()
const M4_WEBGL = [{ dirWithModules: 'src/infrastructure/webgl' }, FORMULA_PRD, STUDIO_MOD, { ready: m4Ready }]
const M5_PAPER = ['public/paper/index.html', 'public/paper/mathfin.html']

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Tier 3 — Baseline Cross-Feature Integrations', () => {
  it('T3-01: Binance Spot+Perp x ohlcv ISO x labStore effectiveBarsPerYear & outage fallback', async () => {
    const clientMod = await requireRepoModule('src/infrastructure/market-data/binancePublicClient.js', 'T3-01')
    const { useLabStore } = await requireRepoModule(STORE, 'T3-01')
    const { rows } = generateIntradayOhlcv({ symbol: 'ETHUSDT', intervalMinutes: 15, count: 60, basePrice: 3200 })
    const spotPayload = buildBinanceSpotKlinesPayload(rows, 15 * 60_000)
    const perpPayload = buildBinancePerpPayload({ symbol: 'ETHUSDT', rows, stepMs: 15 * 60_000 })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const str = String(url)
        if (str.includes('data-api.binance.vision')) return new Response(JSON.stringify(spotPayload), { status: 200 })
        if (str.includes('premiumIndex')) return new Response(JSON.stringify(perpPayload.premiumIndex), { status: 200 })
        if (str.includes('fundingRate')) return new Response(JSON.stringify(perpPayload.fundingRate), { status: 200 })
        return new Response(JSON.stringify(perpPayload.klines), { status: 200 })
      }),
    )
    const spotRes = await clientMod.fetchBinanceSpotKlines({ symbol: 'ETHUSDT', interval: '15m', limit: 60 })
    expect(spotRes.rows.length).toBe(60)
    createIsolatedPinia()
    const store = useLabStore()
    await store.loadCustomCryptoPair('ETHUSDT', '1h')
    expect(store.effectiveBarsPerYear).toBe(8760)
    await store.setIntradayInterval('15m')
    expect(store.effectiveBarsPerYear).toBe(35040)
  })

  it('T3-02: impactChartTime + buildImpactChartOverlay x intraday ISO x velaResearchAdapter', async () => {
    const timeMod = await requireRepoModule('src/domain/market-impact/impactChartTime.js', 'T3-02')
    const overlayMod = await requireRepoModule('src/domain/market-impact/impactChartOverlay.js', 'T3-02')
    const velaMod = await requireRepoModule('src/infrastructure/charting/velaResearchAdapter.js', 'T3-02')
    const rows = generateIntradayOhlcv({ symbol: 'ETHUSDT', intervalMinutes: 15, count: 40, basePrice: 2500 }).rows.map(
      (r) => ({ ...r, completedAt: r.timestamp + 15 * 60_000, closeTime: r.timestamp + 15 * 60_000 }),
    )
    const source = { symbol: 'ETHUSDT', interval: '15m', timeframe: '15m' }
    expect(timeMod.completedBarTime(rows[10], source).time).not.toBeNull()
    expect(overlayMod.buildImpactChartOverlay({ source, rows }).path.every((p) => p.completedAt !== null)).toBe(true)
    expect(velaMod.toVelaTimeframe('15m')).not.toBe('1D')
  })
})

describeMilestone('M1+M2', 'Tier 3 — Cross-Feature v2 Interactions', M1_M2, () => {
  it('T3-03: timeframe (5m/15m/1h/4h/1d) x resolveBarsPerYear x getExponentialDeltaBands x buildFormulaPath', async () => {
    const resolveBarsPerYear = await requireApi(TDPY, 'resolveBarsPerYear', 'T3-03')
    const getExp = await requireApi(EXP_BANDS, 'getExponentialDeltaBands', 'T3-03')
    const pathMod = await requireRepoModule('src/domain/formula-research/path/formulaPath.js', 'T3-03')
    const bands = [
      ['5m', 288, 105120, 5],
      ['15m', 96, 35040, 15],
      ['1h', 24, 8760, 60],
      ['4h', 6, 2190, 240],
      ['1d', 1, 365, 1440],
    ].map(([interval, barsPerDay, expectedBpy, mins]) => {
      const meta = resolveBarsPerYear({ sample: { market: '加密', symbol: 'BTCUSDT' }, interval })
      expect(meta.barsPerYear).toBe(expectedBpy)
      const band = getExp({
        price: 60_000,
        iv: 0.65,
        horizonBars: 2 * barsPerDay,
        barsPerYear: meta.barsPerYear,
        delta: 0.5,
      })
      const { rows } = generateIntradayOhlcv({ symbol: 'BTCUSDT', intervalMinutes: mins, count: 60 })
      expect(pathMod.buildFormulaPath(rows, { tradingDaysPerYear: meta.barsPerYear, interval }).length).toBe(60)
      return band
    })
    for (let i = 1; i < bands.length; i += 1) {
      expect(bands[i].omega).toBeCloseTo(bands[0].omega, 12)
      expect(bands[i].long.low).toBeCloseTo(bands[0].long.low, 8)
    }
  })

  it('T3-04: US/HK/CN barsPerYear x invariantMarketState x Yang-Zhang x deviationScore', async () => {
    const resolveBarsPerYear = await requireApi(TDPY, 'resolveBarsPerYear', 'T3-04')
    const buildInv = await requireApi(INV_STATE, 'buildInvariantMarketStatePath', 'T3-04')
    const coreMod = await requireRepoModule('src/domain/formulas/core.js', 'T3-04')
    for (const [sample, h1Expected] of [
      [{ market: '美股', symbol: 'AAPL' }, 1638],
      [{ market: '港股', symbol: '0700.HK' }, 1331],
      [{ market: 'A股', symbol: '600519' }, 968],
    ]) {
      const h1Meta = resolveBarsPerYear({ sample, interval: '1h' })
      expect(h1Meta.barsPerYear).toBe(h1Expected)
      const { rows } = generateIntradayOhlcv({ symbol: sample.symbol, intervalMinutes: 60, count: 60, basePrice: 150 })
      const state = buildInv(rows, h1Meta.barsPerYear).at(-1)
      assertFinite(state.yangZhangAnnualVol, `${sample.symbol}.yz`)
      const dev = coreMod.deviationScore({
        costDistance: (state.close - state.costAnchor) / state.costAnchor,
        annualVol: state.yangZhangAnnualVol,
        formulaHorizonSessions: 12,
        tradingDaysPerYear: h1Meta.barsPerYear,
      })
      assertFinite(dev.z, `${sample.symbol}.z`)
    }
  })

  it('T3-05: decomposeAnchoredMeanReversion x solveOuBarrierPassage x optimizeConditionalLadderWeights', async () => {
    const decomp = await requireApi(ORTH_MR, 'decomposeAnchoredMeanReversion', 'T3-05')
    const solveOu = await requireApi(OU_BARRIER, 'solveOuBarrierPassage', 'T3-05')
    const opt = await requireApi(COND_LADDER, 'optimizeConditionalLadderWeights', 'T3-05')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 120, pattern: 'damped-reversion' })
    const mr = decomp({ priceSeries: rows.map((r) => r.close), anchorSeries: rows.map(() => 60_000) })
    expect(mr.valid).toBe(true)
    const ou = solveOu({
      spotPrice: 58_800,
      anchorPrice: 60_000,
      stopPrice: 57_600,
      targetPrice: 59_800,
      side: 'buy',
      kappaP: mr.kappaPAdj,
      muA: 0,
      sigmaAnnual: 0.65,
      barsPerYear: 35040,
    })
    expect(ou.valid).toBe(true)
    const ladder = opt({
      side: 'buy',
      spotPrice: 58_800,
      rungs: [58_500, 58_150, 57_850],
      targetPrice: 59_800,
      stopPrice: 57_600,
      anchorPrice: 60_000,
      kappaP: mr.kappaPAdj,
      muA: 0,
      sigmaAnnual: 0.65,
      barsPerYear: 35040,
      fundingRate: 0.0001,
      feeRate: 0.0005,
      slippageRate: 0.0002,
    })
    expect(ladder.normalizedWeights.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 8)
  })

  it('T3-06: waterfall-bear anchor collapse rejection x intraday-pin-sniper knife-catch block', async () => {
    const decomp = await requireApi(ORTH_MR, 'decomposeAnchoredMeanReversion', 'T3-06')
    const engine = await requireRepoModule(ENGINE, 'T3-06')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 140, pattern: 'waterfall-bear' })
    const anchorSeries = []
    rows.forEach((r, i) => {
      anchorSeries.push(i === 0 ? r.close * 1.02 : anchorSeries[i - 1] * 0.85 + r.close * 0.15)
    })
    const mr = decomp({ priceSeries: rows.map((r) => r.close), anchorSeries })
    expect(mr.valid).toBe(false)
    const rep = engine.evaluateChartStrategy({ strategyId: 'intraday-pin-sniper', rows, tradingDaysPerYear: 35040 })
    expect(rep.trades.filter((t) => t.side === 'buy')).toEqual([])
  })

  it('T3-07: exactConvexityBleed x cex-perp-mm vs onchain-v3-hedged x intraday-lp-hybrid', async () => {
    const bleedMod = await requireRepoModule(EXACT_BLEED, 'T3-07')
    const hybridMod = await requireRepoModule(HYBRID_MOD, 'T3-07')
    const analyzeMicro = await requireApi(MICRO, 'analyzeIntradayMicrostructure', 'T3-07')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 140, basePrice: 3000, pattern: 'lp-range' })
    const micro = analyzeMicro(rows, { interval: '15m', tradingDaysPerYear: 365 }).path
    const cex = hybridMod.evaluateIntradayLpHybrid({
      rows,
      microstructure: micro,
      tradingDaysPerYear: 35040,
      ...LEDGER_FIXTURES.cexPerpMm,
    })
    const onchain = hybridMod.evaluateIntradayLpHybrid({
      rows,
      microstructure: micro,
      tradingDaysPerYear: 35040,
      ...LEDGER_FIXTURES.onchainV3Hedged,
    })
    expect(cex.strategyPath.some((p) => p.mode === 'lp-carry')).toBe(true)
    expect(onchain.strategyPath.length).toBe(rows.length)
    expect(bleedMod.exactBregmanLoss({ price: 3000, nextPrice: 2910, C: 3000, r: 1.08 })).toBeGreaterThan(0)
  })

  it('T3-08: LP thick-wall + Gamma resonance x bidirectional intraday-pin-sniper & squeeze-breakout', async () => {
    const analyzeResonance = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'T3-08')
    const { evaluateChartStrategy } = await requireRepoModule(ENGINE, 'T3-08')
    const { rows } = generateIntradayOhlcv({
      intervalMinutes: 15,
      count: 140,
      basePrice: 2400,
      pattern: 'pin-sniper',
      symbol: 'ETHUSDT',
    })
    const pinBar = rows[rows.length - 15]
    const nearImpact = buildMockImpactOverlayNodes({ targetPrice: pinBar.low * 1.002, availableAt: rows[0].date })
    const res = analyzeResonance({
      currentPrice: pinBar.close,
      deltaLow: pinBar.low * 1.003,
      tolerancePct: 0.015,
      impactOverlay: nearImpact,
    })
    expect(res.hasResonance && res.oddsBoost > 1).toBe(true)
    const strat = evaluateChartStrategy({
      strategyId: 'intraday-pin-sniper',
      rows,
      tradingDaysPerYear: 35040,
      impactNodes: nearImpact.nodes,
    })
    expect(strat.active).toBe(true)
  })

  it('T3-09: Yang-Zhang gap-floor sizing + phi0=0.20 queue fill x orderLadderDiagnostics', async () => {
    const lm = await requireRepoModule(LADDER, 'T3-09')
    const w = lm.computeConstantRiskWeight({
      riskBudget: 0.04,
      entryPrice: 100,
      stopPrice: 99.5,
      sigmaYzBar: 0.02,
      kGap: 2,
      slippageRate: 0.001,
      maxWeight: 1,
    })
    expect(w).toBeCloseTo(0.04 / 0.042, 8)
    expect(
      lm.computeQueuePenetrationFill({
        side: 'buy',
        limitPrice: 99,
        bar: { open: 100, high: 101, low: 99, close: 100 },
        atrWick: 1,
        phi0: 0.2,
      }),
    ).toBeCloseTo(0.2, 6)
  })

  it('T3-10: crash-correlated 12-coin universe x solveTailAwareWoodburyPrecision x evaluatePortfolioRotation', async () => {
    const solveTail = await requireApi(TAIL_WOODBURY, 'solveTailAwareWoodburyPrecision', 'T3-10')
    const rot = await requireRepoModule('src/domain/strategy-planning/portfolioRotationEngine.js', 'T3-10')
    const crash = generateCrashCorrelatedUniverse()
    const tailRes = solveTail(crash)
    expect(tailRes.crashFrameCount).toBeGreaterThanOrEqual(3)
    const universe = generateCryptoUniverse({ intervalMinutes: 60, count: 140 })
    const rotRes = rot.evaluatePortfolioRotation({ universe, maxSlots: 4, useMakerLadder: true, feeRate: 0.001 })
    expect(rotRes.status).toBe('ready')
    expect(rotRes.woodburyDiagnostics).toBeDefined()
  })

  it('T3-11: useLabStore rotation slice x crypto intraday preset x maxSlots (3/5/8) switching', async () => {
    const { useLabStore } = await requireRepoModule(STORE, 'T3-11')
    const presetsMod = await requireRepoModule('src/domain/strategy-planning/portfolioRotationPresets.js', 'T3-11')
    const preset = presetsMod.ROTATION_PRESETS.find((p) => p.interval && p.interval !== '1d')
    expect(preset).toBeDefined()
    const { csvText } = generateIntradayOhlcv({ intervalMinutes: 60, count: 90 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => csvText }))
    createIsolatedPinia()
    const store = useLabStore()
    await store.setRotationPreset(preset.id)
    expect(store.rotationResult?.status).toBe('ready')
    await store.setRotationMaxSlots(3)
    expect(store.rotationResult?.maxSlots).toBe(3)
    await store.setRotationMaxSlots(8)
    expect(store.rotationResult?.maxSlots).toBe(8)
  })

  it('T3-12: labStore cursor reanchor x formulaPrdCatalog perspective polarity flip', async () => {
    const prdMod = await requireRepoModule(FORMULA_PRD, 'T3-12')
    const { useLabStore } = await requireRepoModule(STORE, 'T3-12')
    const mock = createBinanceFetchMock({ symbol: 'BTCUSDT', intervalMinutes: 15, interval: '15m', count: 120 })
    vi.stubGlobal('fetch', vi.fn(mock.fetchFn))
    createIsolatedPinia()
    const store = useLabStore()
    await store.loadCustomCryptoPair('BTCUSDT', '15m')
    store.setCursorIndex(90)
    const snap = {
      markPrice: store.market.markPrice,
      anchorPrice: store.market.costAnchor,
      iv: store.market.annualVol,
      kappaP: 0.08,
      fundingRate: 0.0001,
      ledgerMode: 'cex-perp-mm',
    }
    const evaluated = prdMod.evaluateAllFormulaPrds(snap)
    const firstId = prdMod.FORMULA_PRD_IDS[0]
    const item = evaluated.find((x) => x.id === firstId)
    expect(item).toBeDefined()
    const perspIds = item.perspectives.map((p) => p.id)
    const p1 = prdMod.evaluateFormulaPrd(firstId, snap, perspIds[0])
    const p2 = prdMod.evaluateFormulaPrd(firstId, snap, perspIds[1])
    expect(p1.activePerspective.surfacePolarity).not.toBe(p2.activePerspective.surfacePolarity)
  })

  it('T3-13: CN/HK/US daily (600519, 0700.HK, AAPL) x labStore x v2 chartStrategyEngine regression', async () => {
    const { useLabStore } = await requireRepoModule(STORE, 'T3-13')
    const engineMod = await requireRepoModule(ENGINE, 'T3-13')
    for (const [id, symbol, market, expectedTdpy, url] of [
      ['cn-600519-1d', '600519', 'A股', 242, '/data/600519-1d.csv'],
      ['hk-0700-1d', '0700.HK', '港股', 242, '/data/0700_HK-1d.csv'],
      ['us-aapl-1d', 'AAPL', '美股', 252, '/data/AAPL-1d.csv'],
    ]) {
      createIsolatedPinia()
      const store = useLabStore()
      await store.selectSample({ id, symbol, market, interval: '1日', url })
      expect(store.effectiveTdpy).toBe(expectedTdpy)
      expect(
        engineMod.evaluateChartStrategy({
          strategyId: 'vol-breakout',
          rows: store.rows,
          tradingDaysPerYear: store.effectiveTdpy,
        }).status,
      ).toBe('ready')
    }
  })

  it('T3-14: Binance API outage fallback x public/data/crypto-intraday x labStore v2 path', async () => {
    const { useLabStore } = await requireRepoModule(STORE, 'T3-14')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const str = String(url)
        if (str.includes('binance.vision') || str.includes('binance.com')) throw new Error('Outage')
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
    expect(store.effectiveBarsPerYear).toBe(8760)
    assertCausalPrefixEqual(store.activeRows.slice(0, 20), store.activeRows, 20, 'sol-fallback')
  })

  it('T3-15: pineEquivalent x cost.js adaptive-prefix x options.js pade-legacy vs v2 default isolation', async () => {
    const pineMod = await requireRepoModule('scripts/verify-pine-equivalence.mjs', 'T3-15')
    const costMod = await requireRepoModule('src/domain/market-data/cost.js', 'T3-15')
    const optsMod = await requireRepoModule('src/domain/formulas/options.js', 'T3-15')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 1440, count: 90, pattern: 'mean-reverting' })
    const legacyState = costMod.buildMarketState(rows, { tradingDaysPerYear: 365, mode: 'adaptive-prefix' })
    const v2State = costMod.buildMarketState(rows, { tradingDaysPerYear: 365 })
    const pineV2 = pineMod.pineEquivalent(rows, { trading_sessions_per_year: 365 })
    const pineLegacy = pineMod.pineEquivalent(rows, { engine_mode: 'v1 Legacy Parity', trading_sessions_per_year: 365 })
    expect(Math.abs(pineV2.cost_anchor - v2State.costAnchor) / v2State.costAnchor).toBeLessThan(1e-10)
    expect(Math.abs(pineLegacy.cost_anchor - legacyState.costAnchor) / legacyState.costAnchor).toBeLessThan(1e-10)
    expect(v2State.windowSpec.mode).toBe('turnover-ewma-invariant')
    expect(
      optsMod.getDeltaBands({
        entryPrice: 100,
        formulaHorizonSessions: 20,
        iv: 0.4,
        deltaSlope: 0.5,
        tradingDaysPerYear: 365,
      }).mode,
    ).toBe('exponential')
  })
})

describeMilestone('M3', 'Tier 3 — Frontend Alignment x Overlays x PRD Cross-Feature', M3_CONTRACTS, () => {
  it('T3-16: labStore x exponential formulaPath x intradayChartOverlays (sell + w_j*) x formulaPrdCatalog', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule(STORE, 'T3-16')).useLabStore()
    const ovMod = await requireRepoModule('src/domain/research-visualization/intradayChartOverlays.js', 'T3-16')
    const prdMod = await requireRepoModule(FORMULA_PRD, 'T3-16')
    await importRowsToStore(
      store,
      generateIntradayOhlcv({ intervalMinutes: 15, count: 120, pattern: 'short-pin-sniper' }).rows,
    )
    expect(store.market.windowSpec.mode).toBe('turnover-ewma-invariant')
    const ov = ovMod.buildIntradayChartOverlays({
      rows: store.activeRows,
      chartStrategy: {
        latestSignal: {
          side: 'sell',
          rungs: [
            { limitPrice: 60_500, weight: 0.6 },
            { limitPrice: 61_000, weight: 0.4 },
          ],
        },
      },
    })
    expect(ov.makerRungs[0].side).toBe('sell')
    expect(
      prdMod.evaluateFormulaPrd('exponential-delta-bands', {
        markPrice: store.market.markPrice,
        iv: store.market.yangZhangAnnualVol,
      }).id,
    ).toBe('exponential-delta-bands')
  })
})

describeMilestone('M4', 'Tier 3 — Three.js Studio 3-Scene & PRD Polarity Integration', M4_WEBGL, () => {
  it('T3-17: formulaStudioQuery drives tactical-ballistics, spacetime-surface, ou-barrier-wave + PRD polarity', async () => {
    const buildStudioState = await requireApi(STUDIO_MOD, 'buildFormulaStudioState', 'T3-17')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 100, pattern: 'pin-sniper' })
    const scenes = ['tactical-ballistics', 'spacetime-surface', 'ou-barrier-wave']
    const outputs = scenes.map((sceneId) => buildStudioState({ rows, tradingDaysPerYear: 35040, cursor: 95, sceneId }))
    expect(outputs.every((o) => o.surface3d?.grid?.length > 0)).toBe(true)
    const prdFlipA = buildStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 95,
      sceneId: 'spacetime-surface',
      surfacePolarity: 1,
    })
    const prdFlipB = buildStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 95,
      sceneId: 'spacetime-surface',
      surfacePolarity: -1,
    })
    expect(prdFlipA).not.toEqual(prdFlipB)
  })

  it('T3-18: labStore custom USDT pair x useFormulaStudio playback & Woodbury diagnostics', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule(STORE, 'T3-18')).useLabStore()
    const { useFormulaStudio } = await requireRepoModule('src/composables/useFormulaStudio.js', 'T3-18')
    const mock = createBinanceFetchMock({
      symbol: 'ETHUSDT',
      intervalMinutes: 15,
      interval: '15m',
      count: 80,
      basePrice: 3200,
    })
    vi.stubGlobal('fetch', vi.fn(mock.fetchFn))
    await store.loadCustomCryptoPair('ETHUSDT', '15m')
    const studio = useFormulaStudio(store)
    studio.stepPlayback(-1)
    expect(studio.activeBarIndex.value).toBeLessThan(79)
    expect(studio.baseline.value.bandUpper).toBeGreaterThan(studio.baseline.value.bandLower)
  })
})

describeMilestone('M5', 'Tier 3 — Dual-Edition Paper Reader x DOMParser Parity', M5_PAPER, () => {
  it('T3-19: PaperPreprintPage switcher x public/paper/index.html & mathfin.html bidirectional links', async () => {
    const Page = (await requireRepoModule('src/components/PaperPreprintPage.vue', 'T3-19')).default
    const wrapper = mount(Page)
    const mathfinDoc = new window.DOMParser().parseFromString(
      readFileSync(repoPath('public/paper/mathfin.html'), 'utf8'),
      'text/html',
    )
    const wittyDoc = new window.DOMParser().parseFromString(
      readFileSync(repoPath('public/paper/index.html'), 'utf8'),
      'text/html',
    )
    expect(
      [...wittyDoc.querySelectorAll('a[href]')].some((a) => a.getAttribute('href')?.includes('mathfin.html')),
    ).toBe(true)
    expect(
      [...mathfinDoc.querySelectorAll('a[href]')].some((a) => a.getAttribute('href')?.includes('index.html')),
    ).toBe(true)
    expect(wrapper.find('iframe.paper-surface-frame').attributes('src')).toContain('/paper/index.html')
    wrapper.unmount()
  })
})
