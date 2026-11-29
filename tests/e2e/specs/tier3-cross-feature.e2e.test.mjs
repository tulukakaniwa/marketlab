import { readFileSync } from 'node:fs'
import { ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertCausalPrefixEqual,
  assertFinite,
  createIsolatedPinia,
  repoPath,
  requireApi,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  buildBinancePerpPayload,
  buildBinanceSpotKlinesPayload,
  buildMockImpactOverlayNodes,
  createBinanceFetchMock,
  generateCryptoUniverse,
  generateIntradayOhlcv,
} from '../helpers/e2eFixtures.mjs'

const TDPY = 'src/domain/market-data/tdpy.js'
const MICRO = 'src/domain/market-data/intradayMicrostructure.js'
const ENGINE = 'src/domain/strategy-planning/chartStrategyEngine.js'
const STORE = 'src/stores/labStore.js'
const RESONANCE = 'src/domain/strategy-planning/intradayResonance.js'
const LADDER = 'src/domain/strategy-planning/makerLadderExecution.js'
const DIAG = 'src/domain/strategy-planning/orderLadderDiagnostics.js'
const HYBRID_MOD = 'src/domain/strategy-planning/intradayLpHybridEngine.js'
const STUDIO_MOD = 'src/domain/formula-research/formulaStudioQuery.js'
const evalS = (fn, strategyId, rows, extra = {}) => fn({ strategyId, rows, tradingDaysPerYear: 35040, ...extra })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Tier 3: Pairwise Cross-Feature Interactions', () => {
  it('T3-01: timeframe (5m/15m/1h/4h/1d) x resolveBarsPerYear x getDeltaBands x buildFormulaPath scaling invariance', async () => {
    const resolveBarsPerYear = await requireApi(TDPY, 'resolveBarsPerYear', 'M1 barsPerYear operator')
    const optionsMod = await requireRepoModule('src/domain/formulas/options.js')
    const pathMod = await requireRepoModule('src/domain/formula-research/path/formulaPath.js')
    const optBase = { entryPrice: 60000, iv: 0.65, deltaSlope: 0.5 }
    const bands = [
      ['5m', 288, 105120, 5],
      ['15m', 96, 35040, 15],
      ['1h', 24, 8760, 60],
      ['4h', 6, 2190, 240],
      ['1d', 1, 365, 1440],
    ].map(([interval, barsPerDay, expectedBpy, mins]) => {
      const meta = resolveBarsPerYear({ sample: { market: '加密', symbol: 'BTCUSDT' }, interval })
      expect(meta.barsPerYear).toBe(expectedBpy)
      expect(meta.barsPerDay).toBe(barsPerDay)
      const band = optionsMod.getDeltaBands({
        ...optBase,
        formulaHorizonSessions: 2 * barsPerDay,
        tradingDaysPerYear: meta.barsPerYear,
      })
      const { rows } = generateIntradayOhlcv({ symbol: 'BTCUSDT', intervalMinutes: mins, count: 60 })
      expect(pathMod.buildFormulaPath(rows, { tradingDaysPerYear: meta.barsPerYear, interval }).length).toBe(60)
      return band
    })
    for (let i = 1; i < bands.length; i += 1) {
      expect(bands[i].wave).toBeCloseTo(bands[0].wave, 12)
      expect(bands[i].rT).toBeCloseTo(bands[0].rT, 12)
      expect(bands[i].long.low).toBeCloseTo(bands[0].long.low, 8)
      expect(bands[i].long.high).toBeCloseTo(bands[0].long.high, 8)
    }
  })

  it('T3-02: US/HK/CN intraday barsPerYear x buildMarketStatePath x deviationScore Z-score consistency', async () => {
    const resolveBarsPerYear = await requireApi(TDPY, 'resolveBarsPerYear', 'M1 barsPerYear operator')
    const costMod = await requireRepoModule('src/domain/market-data/cost.js')
    const coreMod = await requireRepoModule('src/domain/formulas/core.js')
    const markets = [
      [{ market: '美股', symbol: 'AAPL' }, 252, 1638],
      [{ market: '港股', symbol: '0700.HK' }, 242, 1331],
      [{ market: 'A股', symbol: '600519' }, 242, 968],
    ]
    for (const [sample, daily, h1Expected] of markets) {
      expect(resolveBarsPerYear({ sample, interval: '1d' }).barsPerYear).toBe(daily)
      const h1Meta = resolveBarsPerYear({ sample, interval: '1h' })
      expect(h1Meta.barsPerYear).toBe(h1Expected)
      const { rows } = generateIntradayOhlcv({ symbol: sample.symbol, intervalMinutes: 60, count: 60, basePrice: 150 })
      const { costDistance, annualVol } = costMod.buildMarketStatePath(rows, h1Meta.barsPerYear).at(-1)
      assertFinite(annualVol, `${sample.symbol}.annualVol`)
      const dev = coreMod.deviationScore({
        costDistance,
        annualVol,
        formulaHorizonSessions: 12,
        tradingDaysPerYear: h1Meta.barsPerYear,
      })
      assertFinite(dev.z, `${sample.symbol}.z`)
    }
  })

  it('T3-03: invertDeltaBand squeeze quantile (<=25%) x UTC slot V_tilde >= 1.6 x session-squeeze-breakout', async () => {
    const analyzeMicro = await requireApi(MICRO, 'analyzeIntradayMicrostructure', 'M2 microstructure')
    const engineMod = await requireRepoModule(ENGINE)
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 160, pattern: 'squeeze-breakout' })
    const microRes = analyzeMicro(rows, { interval: '15m', tradingDaysPerYear: 365 })
    expect(microRes.status).toBe('ready')
    expect(microRes.path.length).toBe(rows.length)
    expect(microRes.path[rows.length - 12].slotVolumeRatio).toBeGreaterThanOrEqual(1.6)
    const res = evalS(engineMod.evaluateChartStrategy, 'session-squeeze-breakout', rows, { feeRate: 0.0005 })
    expect(res.active).toBe(true)
    expect(res.strategyId).toBe('session-squeeze-breakout')
    expect(res.trades.length + (res.activePosition ? 1 : 0) + (res.latestSignal ? 1 : 0)).toBeGreaterThan(0)
  })

  it('T3-04: LP thick-wall + Options Gamma resonance x intradayResonance x intraday-pin-sniper odds boost', async () => {
    const analyzeResonance = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'M2')
    const { evaluateChartStrategy } = await requireRepoModule(ENGINE)
    const { rows } = generateIntradayOhlcv({
      intervalMinutes: 15,
      count: 140,
      basePrice: 2400,
      pattern: 'pin-sniper',
      symbol: 'ETHUSDT',
    })
    const pinBar = rows[rows.length - 15]
    const nearImpact = buildMockImpactOverlayNodes({ targetPrice: pinBar.low * 1.002, availableAt: rows[0].date })
    const farImpact = buildMockImpactOverlayNodes({ targetPrice: pinBar.low * 1.45, availableAt: rows[0].date })
    const baseReq = { currentPrice: pinBar.close, deltaLow: pinBar.low * 1.003, tolerancePct: 0.015 }
    const aligned = analyzeResonance({ ...baseReq, impactOverlay: nearImpact })
    const unaligned = analyzeResonance({ ...baseReq, impactOverlay: farImpact })
    expect(aligned.hasResonance).toBe(true)
    expect(aligned.resonanceStrength).toBeGreaterThan(unaligned.resonanceStrength)
    expect(aligned.oddsBoost).toBeGreaterThan(1)
    const baseStrat = evalS(evaluateChartStrategy, 'intraday-pin-sniper', rows)
    const strat = evalS(evaluateChartStrategy, 'intraday-pin-sniper', rows, { impactNodes: nearImpact.nodes })
    expect(strat.strategyId).toBe('intraday-pin-sniper')
    expect(strat.active).toBe(true)
    expect(strat.trades.length + (strat.activePosition ? 1 : 0) > 0 || strat.latestSignal !== null).toBe(true)
    const findRes = (r) =>
      r.resonance ??
      r.latestSignal?.resonance ??
      r.activePosition?.resonance ??
      r.trades.find((t) => t.resonance)?.resonance ??
      r.strategyPath.find((p) => p.hasResonance || p.resonance?.hasResonance)
    const [stratRes, baseRes] = [findRes(strat), findRes(baseStrat)]
    const stratOdds = stratRes?.oddsBoost ?? stratRes?.resonance?.oddsBoost ?? 1
    const baseOdds = baseRes?.oddsBoost ?? baseRes?.resonance?.oddsBoost ?? 1
    expect(Boolean(stratRes?.hasResonance || stratRes?.resonance?.hasResonance || stratOdds > 1)).toBe(true)
    expect(stratOdds > baseOdds || !baseRes).toBe(true)
  })

  it('T3-05: dual-reset Session VWAP + netCarry x getDeltaBandCurvature bleed x intraday-lp-hybrid', async () => {
    const opsMod = await requireRepoModule('src/domain/formulas/deltaBandOperators.js')
    const computeBleed = requireExport(opsMod, 'getDeltaBandCurvatureBleed', 'M2 negative convexity bleed')
    const analyzeMicro = await requireApi(MICRO, 'analyzeIntradayMicrostructure')
    const curvature = opsMod.getDeltaBandCurvature({ price: 3000, cost: 3000, ratio: 1.06 })
    const bleed = computeBleed({ price: 3000, cost: 3000, ratio: 1.06, barVol: 0.004 })
    expect(curvature).toBeLessThan(0)
    expect(bleed?.status).toBe('ok')
    expect(bleed.bleedPerBar).toBeCloseTo(0.5 * Math.abs(curvature) * 3000 * 3000 * 0.004 * 0.004, 10)
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 140, basePrice: 3000, pattern: 'lp-range' })
    const microRes = analyzeMicro(rows, { interval: '15m', tradingDaysPerYear: 365 })
    expect(microRes.status).toBe('ready')
    expect(microRes.path.some((m) => Number.isFinite(m.utc24hVwap) && Number.isFinite(m.funding8hVwap))).toBe(true)
    const evalHybrid = await requireApi(HYBRID_MOD, 'evaluateIntradayLpHybrid', 'M3')
    const hybrid = evalHybrid({
      rows,
      microstructure: microRes.path,
      tradingDaysPerYear: 35040,
      feeRate: 0.001,
      feeCarryPerBar: 0.0003,
      fundingCarryPerBar: 0.00005,
    })
    expect(hybrid.strategyPath.some((p) => p.mode === 'lp-carry')).toBe(true)
  })

  it('T3-06: intraday-lp-hybrid transitions off LP on breakout (Strategy 2) and on discount pin (Strategy 1)', async () => {
    const engineMod = await requireRepoModule(ENGINE)
    for (const pattern of ['squeeze-breakout', 'pin-sniper']) {
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 140, basePrice: 3000, pattern })
      const res = engineMod.evaluateChartStrategy({ strategyId: 'intraday-lp-hybrid', rows, tradingDaysPerYear: 35040 })
      expect(res.active).toBe(true)
      expect(res.strategyId).toBe('intraday-lp-hybrid')
      expect(res.strategyPath.some((p) => p.mode && p.mode !== 'lp-carry')).toBe(true)
    }
  })

  it('T3-07: 6*f_roundtrip fee barrier + R/R >= 1.6 x sqrt(P) Maker ladder x solveFirstPassage diagnostics', async () => {
    const lm = await requireRepoModule(LADDER)
    const { evaluateOrderLadderDiagnostics } = await requireRepoModule(DIAG)
    const buildCausal = await requireApi('src/domain/market-model/causalModel.js', 'buildCausalModelSnapshot')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 80, basePrice: 2000, pattern: 'pin-sniper' })
    const obsIdx = rows.length - 16
    const p = rows[obsIdx].close
    const causalState = buildCausal({ rows, tradingDaysPerYear: 35040, observationIndex: obsIdx }).state
    expect(causalState.status).toBe('ready')
    const stopPrice = lm.clampStopPrice({ side: 'buy', entryPrice: p, candidateStop: p * 0.85, maxRiskDistance: 0.09 })
    expect(stopPrice).toBeCloseTo(p * 0.91, 8)
    const sStop = lm.clampStopPrice({ side: 'sell', entryPrice: p, candidateStop: p * 1.2, maxRiskDistance: 0.09 })
    expect(sStop).toBeCloseTo(p * 1.09, 8)
    expect(lm.computeConstantRiskWeight({ riskBudget: 0.04, entryPrice: 100, stopPrice: 92 })).toBeCloseTo(0.5, 8)
    expect(
      lm.evaluateFeeBarrier({ expectedEntryPrice: 100, targetPrice: 100.5, stopPrice: 99.7, roundtripFeeRate: 0.001 })
        .passed,
    ).toBe(false)
    const targetPrice = p * 1.12
    const shared = {
      side: 'buy',
      targetPrice,
      stopPrice,
      roundtripFeeRate: 0.001,
      riskBudget: 0.04,
      causalState,
      horizonSessions: 12,
    }
    const ladder = lm.evaluateSqrtMakerLadder({ ...shared, signalClose: p, floorPrice: p * 0.94, atr: 0.015 })
    expect(ladder.status).toBe('ready')
    expect(ladder.passed && ladder.feeBarrier.passed).toBe(true)
    expect(ladder.rungs.map((r) => r.weight)).toEqual([0.25, 0.35, 0.4])
    const s = ladder.rungs.map((r) => Math.sqrt(r.limitPrice))
    expect(s[0] - s[1]).toBeCloseTo(s[1] - s[2], 8)
    const orders = ladder.rungs.map((r) => ({
      role: `rung-${r.level}`,
      side: 'buy',
      price: r.limitPrice,
      notional: 1000 * r.weight,
      amount: (1000 * r.weight) / r.limitPrice,
      stopPrice,
      targetPrice,
    }))
    const diagArgs = { ...shared, orders, markPrice: causalState.markPrice, addToPrice: ladder.rungs[2].limitPrice }
    const diag = evaluateOrderLadderDiagnostics(diagArgs)
    expect(diag.status).toBe('ready')
    expect(diag.sqrtLadderSummary.feeBarrier.passed).toBe(true)
    expect(diag.sqrtLadderSummary.makerWeights).toEqual([0.25, 0.35, 0.4])
    for (const o of diag.orders) {
      expect(o.fillBeforeTargetProb + o.targetBeforeFillProb + o.neitherProb).toBeCloseTo(1, 6)
      const sp = o.sqrtPassage
      expect(sp.fillBeforeTargetProb + sp.targetBeforeFillProb + sp.neitherProb).toBeCloseTo(1, 6)
    }
  })

  it('T3-08: Theorem 1 monotonic AR(1) (0 < rho < 1) x finite q (0.68 vs q>=1) x pin-sniper 38% profit lock', async () => {
    const coreMod = await requireRepoModule('src/domain/formulas/core.js')
    const shortHoldMod = await requireRepoModule('src/domain/formulas/shortHold.js')
    const ar = coreMod.meanReversionHalfLife({ costDistanceSeries: [-0.08, -0.056, -0.039, -0.027, -0.019, -0.013] })
    expect(ar.decayMode).toBe('monotonic-decay')
    expect(ar.arCoefficient).toBeGreaterThan(0)
    expect(ar.arCoefficient).toBeLessThan(1)
    const hl = ar.halfLifeSessions
    const argsBase = { cycleStartPrice: 90, anchorPrice: 100, halfLifeSessions: hl, side: 'long' }
    const args = (targetPrice) => ({ ...argsBase, targetPrice })
    const valid = shortHoldMod.deriveRecoveryHorizon(args(96.8))
    expect(valid.eligible).toBe(true)
    expect(valid.modelHorizonSessions).toBe(Math.ceil(hl * Math.log2(1 / (1 - 0.68))))
    expect(shortHoldMod.deriveRecoveryHorizon(args(100)).eligible).toBe(false)
    expect(shortHoldMod.deriveRecoveryHorizon(args(90)).eligible).toBe(false)
  })

  it('T3-09: analyzeIntradayMicrostructure UTC sessions x evaluateChartStrategy strict causal prefix invariance', async () => {
    const analyzeMicro = await requireApi(MICRO, 'analyzeIntradayMicrostructure')
    const engineMod = await requireRepoModule(ENGINE)
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 160, pattern: 'pin-sniper' })
    const split = 110
    const prefixRows = rows.slice(0, split)
    const mutatedFutureRows = rows.map((r, i) =>
      i >= split ? { ...r, close: r.close * 1.8, high: r.high * 1.9, volume: r.volume * 15 } : r,
    )
    const microPrefix = analyzeMicro(prefixRows, { interval: '15m', tradingDaysPerYear: 365 })
    const microFull = analyzeMicro(mutatedFutureRows, { interval: '15m', tradingDaysPerYear: 365 })
    expect(microPrefix.status).toBe('ready')
    expect(microFull.status).toBe('ready')
    assertCausalPrefixEqual(microPrefix.path, microFull.path, split, 'intradayMicrostructure')
    expect(new Set(microFull.path.map((m) => m.sessionId)).size).toBeGreaterThanOrEqual(3)
    const runEngine = (r) => evalS(engineMod.evaluateChartStrategy, 'structural-repair', r)
    const [pStrat, fStrat] = [runEngine(prefixRows).strategyPath, runEngine(mutatedFutureRows).strategyPath]
    assertCausalPrefixEqual(pStrat, fStrat, split, 'structural-repair')
  })

  it('T3-10: Binance public Spot + Perp client x ohlcv ISO timestamps x labStore effectiveBarsPerYear', async () => {
    const clientMod = await requireRepoModule('src/infrastructure/market-data/binancePublicClient.js', 'M1')
    const fetchSpot = requireExport(clientMod, 'fetchBinanceSpotKlines')
    const fetchPerp = requireExport(clientMod, 'fetchBinancePerpMarket')
    const { useLabStore } = await requireRepoModule(STORE)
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
    const spotRes = await fetchSpot({ symbol: 'ETHUSDT', interval: '15m', limit: 60 })
    const perp = await fetchPerp({ symbol: 'ETHUSDT', interval: '15m', klineLimit: 60 })
    expect(spotRes.rows.length).toBe(60)
    expect(spotRes.rows[0].date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    expect(Number.isFinite(Number(perp.fundingRate))).toBe(true)
    createIsolatedPinia()
    const store = useLabStore()
    await store.loadCustomCryptoPair('ETHUSDT', '1h')
    expect(store.effectiveBarsPerYear).toBe(8760)
    await store.setIntradayInterval('15m')
    expect(store.effectiveBarsPerYear).toBe(35040)
  })

  it('T3-11: Binance API outage fallback x custom USDT pair x labStore cryptoFeedState provenance', async () => {
    const { useLabStore } = await requireRepoModule(STORE)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const str = String(url)
        if (str.includes('binance.vision') || str.includes('binance.com')) throw new Error('Simulated network outage')
        if (str.includes('crypto-intraday/')) {
          const rel = str.slice(str.indexOf('data/crypto-intraday/'))
          return new Response(readFileSync(repoPath(`public/${rel}`), 'utf8'), { status: 200 })
        }
        return new Response('', { status: 404 })
      }),
    )
    createIsolatedPinia()
    const store = useLabStore()
    await store.loadCustomCryptoPair('SOLUSDT', '1h')
    expect(store.rows.length).toBeGreaterThan(10)
    expect(store.cryptoFeedState?.mode).toBe('fallback')
    expect(store.effectiveBarsPerYear).toBe(8760)
  })

  it('T3-12: 15m/1h crypto multi-symbol rotation x useMakerLadder (true vs false) x Score_k ranking', async () => {
    const rotMod = await requireRepoModule('src/domain/strategy-planning/portfolioRotationEngine.js')
    const universe = generateCryptoUniverse({ intervalMinutes: 60, count: 140 })
    const withLadder = rotMod.evaluatePortfolioRotation({ universe, maxSlots: 4, useMakerLadder: true, feeRate: 0.001 })
    const noLadder = rotMod.evaluatePortfolioRotation({ universe, maxSlots: 4, useMakerLadder: false, feeRate: 0.001 })
    expect(withLadder.status).toBe('ready')
    expect(noLadder.status).toBe('ready')
    expect(withLadder.equityCurve.length).toBeGreaterThan(20)
    expect(withLadder.equityCurve[0].date).toMatch(/T\d{2}:\d{2}:/)
  })

  it('T3-13: usePortfolioRotation composable x crypto intraday preset x maxSlots (3/5/8) switching', async () => {
    const rotComp = await requireRepoModule('src/composables/usePortfolioRotation.js')
    const presetsMod = await requireRepoModule('src/domain/strategy-planning/portfolioRotationPresets.js')
    const intradayPreset = presetsMod.ROTATION_PRESETS.find((p) => p.interval && p.interval !== '1d')
    expect(intradayPreset, 'Missing crypto intraday rotation preset in ROTATION_PRESETS (M3)').toBeDefined()
    const { csvText } = generateIntradayOhlcv({ intervalMinutes: 60, count: 90 })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => csvText }))
    const comp = rotComp.usePortfolioRotation(ref([]))
    await comp.setPreset(intradayPreset.id)
    expect(comp.error.value).toBe('')
    expect(comp.result.value?.status).toBe('ready')
    await comp.setMaxSlots(3)
    expect(comp.result.value?.maxSlots).toBe(3)
    await comp.setMaxSlots(8)
    expect(comp.result.value?.maxSlots).toBe(8)
  })

  it('T3-14: labStore cursor reanchor x buildFormulaPath x formulaStudioQuery 3D surface binding', async () => {
    const { useLabStore } = await requireRepoModule(STORE)
    const buildStudioState = await requireApi(STUDIO_MOD, 'buildFormulaStudioState', 'M5')
    const mock = createBinanceFetchMock({ symbol: 'BTCUSDT', intervalMinutes: 15, interval: '15m', count: 120 })
    vi.stubGlobal('fetch', vi.fn(mock.fetchFn))
    createIsolatedPinia()
    const store = useLabStore()
    await store.loadCustomCryptoPair('BTCUSDT', '15m')
    const tdpy = store.effectiveBarsPerYear
    expect(tdpy).toBe(35040)
    const queryAt = (idx) => {
      store.setCursorIndex(idx)
      return buildStudioState({ rows: store.activeRows, tradingDaysPerYear: tdpy, cursor: store.cursor })
    }
    const studioA = queryAt(70)
    const studioB = queryAt(105)
    expect(studioA.surface3d?.grid?.length).toBeGreaterThan(0)
    expect(studioA.surface3d?.deltaBand?.long?.high).toBeGreaterThan(studioA.surface3d?.deltaBand?.long?.low)
    expect(studioB.activeBarIndex).toBeGreaterThan(studioA.activeBarIndex)
    expect(studioA.baseline.anchorPrice).not.toBe(studioB.baseline.anchorPrice)
  })

  it('T3-15: impactChartTime + buildImpactChartOverlay x intraday ISO rows x velaResearchAdapter duration', async () => {
    const timeMod = await requireRepoModule('src/domain/market-impact/impactChartTime.js')
    const overlayMod = await requireRepoModule('src/domain/market-impact/impactChartOverlay.js')
    const velaMod = await requireRepoModule('src/infrastructure/charting/velaResearchAdapter.js')
    const rows = generateIntradayOhlcv({ symbol: 'ETHUSDT', intervalMinutes: 15, count: 40, basePrice: 2500 }).rows.map(
      (r) => ({ ...r, completedAt: r.timestamp + 15 * 60_000, closeTime: r.timestamp + 15 * 60_000 }),
    )
    const source = { symbol: 'ETHUSDT', interval: '15m', timeframe: '15m' }
    const completion = timeMod.completedBarTime(rows[10], source)
    expect(completion.time, `Intraday bar failed completedBarTime: ${completion.reason}`).not.toBeNull()
    expect(overlayMod.buildImpactChartOverlay({ source, rows }).path.every((p) => p.completedAt !== null)).toBe(true)
    expect(velaMod.toVelaTimeframe('15m')).not.toBe('1D')
  })

  it('T3-16: legacy CN/HK/US daily (600519, 0700.HK, AAPL) x labStore x chartStrategyEngine regression', async () => {
    const { useLabStore } = await requireRepoModule(STORE)
    const engineMod = await requireRepoModule(ENGINE)
    for (const [id, symbol, market, expectedTdpy, url] of [
      ['cn-600519-1d', '600519', 'A股', 242, '/data/600519-1d.csv'],
      ['hk-0700-1d', '0700.HK', '港股', 242, '/data/0700_HK-1d.csv'],
      ['us-aapl-1d', 'AAPL', '美股', 252, '/data/AAPL-1d.csv'],
    ]) {
      createIsolatedPinia()
      const store = useLabStore()
      await store.selectSample({ id, symbol, market, interval: '1日', url })
      expect(store.effectiveTdpy).toBe(expectedTdpy)
      expect(store.rows.length).toBeGreaterThan(60)
      expect(store.rows[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      const strat = evalS(engineMod.evaluateChartStrategy, 'vol-breakout', store.rows, {
        tradingDaysPerYear: store.effectiveTdpy,
      })
      expect(strat.status).toBe('ready')
    }
  })

  it('T3-17: constant-risk sizing + Math.max stop x session-squeeze-breakout uncapped right-tail & costLow exit', async () => {
    const { evaluateChartStrategy } = await requireRepoModule(ENGINE)
    const { computeConstantRiskWeight } = await requireRepoModule(LADDER)
    const { rows } = generateIntradayOhlcv({
      intervalMinutes: 15,
      count: 160,
      basePrice: 50000,
      pattern: 'squeeze-breakout',
    })
    const res = evalS(evaluateChartStrategy, 'session-squeeze-breakout', rows, { feeRate: 0.0005 })
    expect(res.active).toBe(true)
    expect(res.strategyId).toBe('session-squeeze-breakout')
    const positions = [...res.trades, ...(res.activePosition ? [res.activePosition] : [])]
    expect(positions.length).toBeGreaterThan(0)
    for (const trade of positions) {
      expect(trade.targetPrice).toBeNull()
      const initStop = trade.initialStop ?? trade.stopPrice
      expect(initStop).toBeGreaterThan(0)
      expect(initStop).toBeLessThan(trade.entryPrice)
      if (!trade.breakevenLocked) expect(trade.stopPrice).toBeLessThan(trade.entryPrice)
      if (Number.isFinite(trade.positionWeight))
        expect(trade.positionWeight > 0 && trade.positionWeight <= 1).toBe(true)
    }
    const narrowW = computeConstantRiskWeight({ riskBudget: 0.04, entryPrice: 100, stopPrice: 95 })
    const wideW = computeConstantRiskWeight({ riskBudget: 0.04, entryPrice: 100, stopPrice: 90 })
    expect(narrowW > wideW && wideW <= 1).toBe(true)
    const hasCostExit = res.trades.some((t) => /cost|破轨|趋势/i.test(String(t.exitReason ?? t.reason ?? '')))
    expect(hasCostExit || res.activePosition?.trailMode === 'uncapped-cost-low-close').toBe(true)
  })
})
