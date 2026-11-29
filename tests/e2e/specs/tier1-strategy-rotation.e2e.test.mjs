import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assertFinite,
  createIsolatedPinia,
  requireApi,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  LP_HYBRID_BASE,
  PIN_SIGNAL_BASE,
  buildMockImpactBundles,
  buildMockImpactOverlayNodes,
  createBinanceFetchMock,
  generateCryptoUniverse,
  generateIntradayOhlcv,
  importRowsToStore,
} from '../helpers/e2eFixtures.mjs'

const LADDER = 'src/domain/strategy-planning/makerLadderExecution.js'
const SIGNALS = 'src/domain/strategy-planning/intradayStrategySignals.js'
const RESONANCE = 'src/domain/strategy-planning/intradayResonance.js'
const ENGINE = 'src/domain/strategy-planning/chartStrategyEngine.js'
const HYBRID = 'src/domain/strategy-planning/intradayLpHybridEngine.js'
const ROT_PRESETS = 'src/domain/strategy-planning/portfolioRotationPresets.js'
const ROT_ENGINE = 'src/domain/strategy-planning/portfolioRotationEngine.js'
const STUDIO = 'src/domain/formula-research/formulaStudioQuery.js'

const evalStrat = (m, strategyId, rows, extra = {}) =>
  m.evaluateChartStrategy({ strategyId, rows, tradingDaysPerYear: 35040, feeRate: 0.001, ...extra })
const rows15 = (count, pattern, extra = {}) =>
  generateIntradayOhlcv({ intervalMinutes: 15, count, pattern, ...extra }).rows
const studioAt = (build, rows, cursor, extra = {}) => build({ rows, tradingDaysPerYear: 35040, cursor, ...extra })
const openStore = async () => (await requireRepoModule('src/stores/labStore.js', 'F15')).useLabStore()
const feeGate = (m, expectedEntryPrice, targetPrice, stopPrice) =>
  m.evaluateFeeBarrier({ expectedEntryPrice, targetPrice, stopPrice, side: 'buy', roundtripFeeRate: 0.001 })
const resAt = (fn, deltaLow, extra = {}) => fn({ currentPrice: 2060, deltaLow, atrPercent: 0.015, ...extra })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Tier 1 — F9: Fee Barrier, R/R >= 1.6, sqrt(P) Ladder & Risk Sizing', () => {
  it('constructs 3-rung sqrt(P)-geometric Maker ladder with weights [0.25, 0.35, 0.40]', async () => {
    const m = await requireRepoModule(LADDER, 'F9')
    const rungs = m.deriveSqrtPriceLadderRungs({ signalClose: 60000, floorPrice: 58200, atr: 0.015 })
    expect(rungs.map((r) => r.weight)).toEqual([0.25, 0.35, 0.4])
    const d1 = Math.sqrt(rungs[0].limitPrice) - Math.sqrt(rungs[1].limitPrice)
    expect(d1).toBeCloseTo(Math.sqrt(rungs[1].limitPrice) - Math.sqrt(rungs[2].limitPrice), 9)
  })
  it('fills causal t+1 rungs with Maker fee discount and constant risk-budget sizing', async () => {
    const m = await requireRepoModule(LADDER, 'F9')
    const row = { date: '2026-03-01T05:15:00.000Z', open: 59950, high: 60200, low: 59100, close: 59800 }
    const fill = m.resolveMakerLadderEntry({ signal: PIN_SIGNAL_BASE, row, index: 21, feeRate: 0.001 })
    expect(fill.feeDrag).toBeCloseTo(0.001 * 0.675, 9)
    expect(fill.positionWeight > 0 && fill.positionWeight <= 1).toBe(true)
  })
  it('evaluates absorbing-corridor solveFirstPassage probabilities via orderLadderDiagnostics', async () => {
    const diagMod = await requireRepoModule('src/domain/strategy-planning/orderLadderDiagnostics.js', 'F9')
    const causalMod = await requireRepoModule('src/domain/market-model/causalModel.js', 'F9')
    const causalState = causalMod.buildCausalModelSnapshot({ rows: rows15(80), tradingDaysPerYear: 35040 }).state
    const spot = causalState.markPrice
    const orders = [0.992, 0.985, 0.978].map((k) => ({
      price: spot * k,
      notional: 3000,
      side: 'buy',
      targetPrice: spot * 1.02,
    }))
    const diag = diagMod.evaluateOrderLadderDiagnostics({
      orders,
      side: 'buy',
      markPrice: spot,
      stopPrice: spot * 0.97,
      targetPrice: spot * 1.02,
      horizonSessions: 16,
      causalState,
    })
    expect(diag.status).toBe('ready')
    assertFinite(diag.orders[0].fillBeforeTargetProb, 'fillBeforeTargetProb')
    assertFinite(diag.orders[0].sqrtPrice, 'sqrtPrice')
    assertFinite(diag.orders[1].sqrtPassage.fillBeforeTargetProb, 'sqrtPassage')
    expect(diag.orders.map((o) => o.makerWeight)).toEqual([0.25, 0.35, 0.4])
    expect(diag.sqrtLadderSummary.makerWeights).toEqual([0.25, 0.35, 0.4])
  })
  it('enforces 6 * f_roundtrip gross edge and R/R >= 1.6 barriers via evaluateFeeBarrier', async () => {
    const m = await requireRepoModule(LADDER, 'F9')
    const pass = feeGate(m, 100, 103.5, 98)
    expect([pass.passed, pass.feeBarrierPassed, pass.rewardRiskPassed]).toEqual([true, true, true])
    ;[pass.grossSpace, pass.requiredFeeBarrier, pass.rewardRiskRatio].forEach((v, i) =>
      expect(v).toBeCloseTo([0.035, 0.006, 1.75][i], 9),
    )
    const fail = feeGate(m, 100, 100.8, 98)
    expect([fail.passed, fail.rewardRiskPassed]).toEqual([false, false])
  })
  it('enforces Math.max buy stop clamp, Math.min sell stop clamp, and constant-risk sizing', async () => {
    const m = await requireRepoModule(LADDER, 'F9')
    const clamp = (side, s) =>
      m.clampStopPrice({ side, entryPrice: 100, candidateStop: s, maxRiskDistance: 0.025, minStopBuffer: 0.001 })
    const riskW = (s) => m.computeConstantRiskWeight({ riskBudget: 0.04, entryPrice: 100, stopPrice: s, maxWeight: 1 })
    ;[clamp('buy', 96), clamp('sell', 104), riskW(96), riskW(92)].forEach((v, i) =>
      expect(v).toBeCloseTo([97.5, 102.5, 1, 0.5][i], 9),
    )
    const ladder = m.evaluateSqrtMakerLadder({ signalClose: 100, floorPrice: 94, targetPrice: 112, stopPrice: 91 })
    expect(ladder.passed).toBe(true)
    expect(ladder.rungs.map((r) => r.weight)).toEqual([0.25, 0.35, 0.4])
  })
})

describe('Tier 1 — F10: LP Thick-Wall & Options Gamma Resonance', () => {
  it('detects overlap resonance between GetDelta.low and Uniswap v3 LP thick-wall nodes', async () => {
    const analyzeRes = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'F10')
    const lpNodes = buildMockImpactOverlayNodes({ targetPrice: 2000 }).nodes.filter((n) => n.kind === 'lp')
    const res = resAt(analyzeRes, 2002, { impactOverlay: { nodes: lpNodes } })
    expect(res.hasResonance && res.lpMatches.length === 1 && res.lpResonanceStrength > 0).toBe(true)
  })
  it('detects overlap resonance between GetDelta.low and Options Gamma walls', async () => {
    const analyzeRes = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'F10')
    const res = resAt(analyzeRes, 1998, { gammaWalls: [{ price: 2000, gamma: 0.004, openInterest: 500 }] })
    expect(res.hasResonance && res.gammaMatches.length === 1 && res.gammaResonanceStrength > 0).toBe(true)
    expect(res.oddsBoost > 1 && res.snrBoost > 1).toBe(true)
  })
  it('amplifies resonance strength and oddsBoost when both LP and Options walls overlap GetDelta.low', async () => {
    const analyzeRes = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'F10')
    const lpWalls = [{ lowerPrice: 1992, upperPrice: 2008, intensity: 0.9 }]
    const single = resAt(analyzeRes, 2000, { lpWalls })
    const both = resAt(analyzeRes, 2000, { lpWalls, gammaWalls: [{ price: 2001, intensity: 0.88 }] })
    expect(both.resonanceStrength > single.resonanceStrength && both.oddsBoost > single.oddsBoost).toBe(true)
  })
  it('returns neutral no-resonance state when impact nodes lie outside tolerance band', async () => {
    const analyzeRes = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'F10')
    const res = resAt(analyzeRes, 2000, { impactOverlay: buildMockImpactOverlayNodes({ targetPrice: 2400 }) })
    expect([res.hasResonance, res.oddsBoost, res.snrBoost]).toEqual([false, 1, 1])
    expect(res.matchedNodes).toEqual([])
  })
  it('integrates buildImpactChartOverlay nodes cleanly into extractResonanceWallNodes and analyzeIntradayResonance', async () => {
    const buildOverlay = await requireApi(
      'src/domain/market-impact/impactChartOverlay.js',
      'buildImpactChartOverlay',
      'F10',
    )
    const mod = await requireRepoModule(RESONANCE, 'F10')
    const { rows } = generateIntradayOhlcv({ symbol: 'ETHUSDT', intervalMinutes: 15, count: 20, basePrice: 2000 })
    const { lp, options } = buildMockImpactBundles({ availableAt: '2026-03-01T00:30:00.000Z', strikePrice: 2000 })
    const overlay = buildOverlay({
      source: { symbol: 'ETHUSDT', interval: '15m', timeframe: '15m' },
      rows: rows.map((r) => ({ ...r, completedAt: r.timestamp + 15 * 60_000 })),
      lp,
      options,
    })
    expect(overlay.path[0].nodes).toEqual([])
    expect(overlay.path.at(-1).nodes.length).toBe(2)
    expect(requireExport(mod, 'extractResonanceWallNodes', 'F10')({ impactOverlay: overlay }).nodes.length).toBe(2)
    const res = resAt(requireExport(mod, 'analyzeIntradayResonance', 'F10'), 2001, { impactOverlay: overlay })
    expect(res.hasResonance && res.matchedNodes.length === 2).toBe(true)
  })
})

describe('Tier 1 — F11: Strategy 1 (intraday-pin-sniper)', () => {
  it('registers intraday-pin-sniper in CHART_STRATEGY_CATALOG', async () => {
    const m = await requireRepoModule(ENGINE, 'F11')
    expect(m.CHART_STRATEGY_CATALOG.some((s) => s.id === 'intraday-pin-sniper')).toBe(true)
    expect(m.normalizeChartStrategyId('intraday-pin-sniper')).toBe('intraday-pin-sniper')
  })
  it('evaluates intraday-pin-sniper on 15m liquidation-pin fixture with causal execution', async () => {
    const m = await requireRepoModule(ENGINE, 'F11')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 160, pattern: 'pin-sniper' })
    const report = evalStrat(m, 'intraday-pin-sniper', rows)
    expect(report.active).toBe(true)
    expect(report.strategyId).toBe('intraday-pin-sniper')
    expect(report.strategyPath.length).toBe(160)
    expect(report.trades.length + (report.activePosition ? 1 : 0)).toBeGreaterThan(0)
  })
  it('sets finite recovery target near q=0.68 and profit lock at 38% (never 0% breakeven washout)', async () => {
    const buildPin = await requireApi(SIGNALS, 'buildPinSniperTradePlan', 'F11')
    const plan = buildPin({
      signalClose: 58200,
      sessionVwap: 60000,
      deltaLow: 58500,
      halfLifeBars: 5,
      stopPrice: 57500,
      feeRate: 0.001,
    })
    expect(plan.eligible).toBe(true)
    expect(plan.recoveryQuantile).toBeCloseTo(0.68, 2)
    expect(plan.ratchetLockFraction).toBeCloseTo(0.38, 2)
    expect(plan.horizonSessions).toBe(Math.ceil(5 * Math.log2(1 / 0.32)))
  })
  it('closes pin-sniper position at endogenous H_bars timeout when target/stop are untouched', async () => {
    const m = await requireRepoModule(LADDER, 'F11')
    const trade = {
      leg: 'intraday-pin-sniper',
      entryIndex: 10,
      entryPrice: 100,
      stopPrice: 95,
      targetPrice: 108,
      horizonSessions: 6,
      feeDrag: 0.000675,
      breakevenLocked: false,
    }
    const bar = { date: '2026-03-01T04:00:00.000Z', open: 100.2, high: 101, low: 99.5, close: 100.5 }
    const exit = m.checkSpotExit(trade, bar, { costLow: 98 }, 15)
    expect(exit.heldSessions).toBe(6)
    expect(exit.reason).toMatch(/到期|timeout/i)
  })
  it('passes resonance metadata into intraday-pin-sniper signal evaluation', async () => {
    const m = await requireRepoModule(ENGINE, 'F11')
    const { rows } = generateIntradayOhlcv({
      symbol: 'ETHUSDT',
      intervalMinutes: 15,
      count: 140,
      pattern: 'pin-sniper',
    })
    const impactNodes = buildMockImpactOverlayNodes({ targetPrice: rows[125].close, availableAt: rows[0].date }).nodes
    const base = evalStrat(m, 'intraday-pin-sniper', rows)
    const res = evalStrat(m, 'intraday-pin-sniper', rows, { impactNodes })
    expect(res.strategyId).toBe('intraday-pin-sniper')
    expect(res.trades.length + (res.activePosition ? 1 : 0) + (res.latestSignal ? 1 : 0)).toBeGreaterThan(0)
    const meta =
      res.resonance ??
      res.latestSignal?.resonance ??
      res.activePosition?.resonance ??
      res.trades.find((t) => t.resonance)?.resonance ??
      res.strategyPath.find((p) => p.hasResonance || p.resonance?.hasResonance)
    expect(Boolean(meta?.hasResonance || (meta?.oddsBoost ?? 1) > 1)).toBe(true)
    expect(res).not.toEqual(base)
  })
})

describe('Tier 1 — F12: Strategy 2 (session-squeeze-breakout)', () => {
  it('registers session-squeeze-breakout in CHART_STRATEGY_CATALOG', async () => {
    const m = await requireRepoModule(ENGINE, 'F12')
    expect(m.CHART_STRATEGY_CATALOG.some((s) => s.id === 'session-squeeze-breakout')).toBe(true)
  })
  it('detects <= 25% same-slot implied vol squeeze + V_tilde >= 1.6 breakout', async () => {
    const m = await requireRepoModule(ENGINE, 'F12')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 180, pattern: 'squeeze-breakout' })
    const report = evalStrat(m, 'session-squeeze-breakout', rows)
    expect(report.active).toBe(true)
    expect(report.strategyId).toBe('session-squeeze-breakout')
    expect(report.strategyPath.length).toBe(180)
    expect(report.trades.length + (report.activePosition ? 1 : 0)).toBeGreaterThan(0)
  })
  it('configures uncapped right-tail exit (targetPrice null) for squeeze-breakout plans', async () => {
    const buildB = await requireApi(SIGNALS, 'buildSqueezeBreakoutPlan', 'F12')
    const plan = buildB({
      signalClose: 61500,
      costLow: 60400,
      slotImpliedVolQuantile: 0.18,
      slotVolumeRatio: 1.85,
      feeRate: 0.001,
    })
    expect(plan.eligible).toBe(true)
    expect(plan.targetPrice).toBeNull()
    expect(plan.trailMode).toBe('uncapped-cost-low-close')
  })
  it('exits uncapped trend position when bar closes below adaptive costLow', async () => {
    const m = await requireRepoModule(LADDER, 'F12')
    const trade = {
      leg: 'session-squeeze-breakout',
      entryIndex: 10,
      entryPrice: 100,
      stopPrice: 97,
      targetPrice: null,
      trailMode: 'uncapped-cost-low-close',
      horizonSessions: 24,
      feeDrag: 0.001,
      breakevenLocked: false,
    }
    const bar = { date: '2026-03-01T08:00:00.000Z', open: 106, high: 106.5, low: 102.5, close: 103 }
    expect(m.checkSpotExit(trade, bar, { costLow: 103.5 }, 14).exitPrice).toBe(103)
  })
  it('triggers pre-settlement momentum decay exit when flat near cost before settlement window', async () => {
    const decayExit = await requireApi(SIGNALS, 'shouldExitPreSettlementDecay', 'F12')
    expect(
      decayExit({ entryPrice: 60000, currentClose: 60080, atr: 400, minutesToSettlement: 15, momentum: -0.0005 }),
    ).toBe(true)
    expect(
      decayExit({ entryPrice: 60000, currentClose: 61500, atr: 400, minutesToSettlement: 15, momentum: 0.008 }),
    ).toBe(false)
  })
})

describe('Tier 1 — F13: Strategy 3 (intraday-lp-hybrid)', () => {
  it('registers intraday-lp-hybrid in CHART_STRATEGY_CATALOG', async () => {
    const m = await requireRepoModule(ENGINE, 'F13')
    expect(m.CHART_STRATEGY_CATALOG.some((s) => s.id === 'intraday-lp-hybrid')).toBe(true)
  })
  it('evaluates intraday-lp-hybrid on range-bound LP fixture with 1.15x carry-vs-bleed rule', async () => {
    const m = await requireRepoModule(ENGINE, 'F13')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 150, pattern: 'lp-range' })
    const report = evalStrat(m, 'intraday-lp-hybrid', rows)
    expect(report.active).toBe(true)
    expect(report.strategyId).toBe('intraday-lp-hybrid')
    expect(report.strategyPath.length).toBe(150)
    expect(report.trades.length + (report.activePosition ? 1 : 0)).toBeGreaterThan(0)
    expect(report.strategyPath.some((p) => p.mode === 'lp-carry')).toBe(true)
  })
  it('deploys uniswapV3Inventory neutral LP rent when netCarry > 1.15 * curvatureBleed', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F13')
    const state = decide(LP_HYBRID_BASE)
    expect(state.mode).toBe('lp-carry')
    expect(state.carryToBleedRatio).toBeGreaterThan(1.15)
    expect(state.lpInventory).toBeDefined()
  })
  it('withdraws LP and signals transition to session-squeeze-breakout on upward breakout close', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F13')
    const state = decide({ ...LP_HYBRID_BASE, markPrice: 3110, currentlyInLp: true })
    expect(state.withdrawLp).toBe(true)
    expect(state.nextStrategyId).toBe('session-squeeze-breakout')
  })
  it('switches to intraday-pin-sniper when price pins below GetDelta.low', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F13')
    expect(decide({ ...LP_HYBRID_BASE, markPrice: 2890 }).nextStrategyId).toBe('intraday-pin-sniper')
  })
})

describe('Tier 1 — F14: Crypto Multi-Symbol Intraday Rotation', () => {
  it('includes a crypto intraday preset in ROTATION_PRESETS', async () => {
    const m = await requireRepoModule(ROT_PRESETS, 'F14')
    const intraday = m.ROTATION_PRESETS.find((p) => p.interval && p.interval !== '1d' && p.market === '加密')
    expect(intraday).toBeDefined()
    expect(intraday.symbols.length).toBeGreaterThanOrEqual(8)
  })
  it('ranks rotation candidates strictly by (E[Upside_k] - 2f) / H_bars,k', async () => {
    const m = await requireRepoModule(ROT_PRESETS, 'F14')
    expect(m.scoreRotationCandidate({ signalClose: 100, targetPrice: 103, horizonSessions: 8 }, 0.001)).toBeGreaterThan(
      m.scoreRotationCandidate({ signalClose: 100, targetPrice: 103, horizonSessions: 24 }, 0.001),
    )
  })
  it('runs evaluatePortfolioRotation on a 12-coin 1h crypto intraday universe', async () => {
    const m = await requireRepoModule(ROT_ENGINE, 'F14')
    const universe = generateCryptoUniverse({ intervalMinutes: 60, count: 120 })
    const opts = { maxSlots: 4, riskBudgetPerSlot: 0.04, feeRate: 0.001 }
    const res = m.evaluatePortfolioRotation({ universe, ...opts })
    expect([res.status, res.summary.closedCount > 0]).toEqual(['ready', true])
    assertFinite(res.summary.totalNetReturn, 'totalNetReturn')
    const barsOnly = universe.map(({ tradingDaysPerYear: _omit, ...item }) => ({ ...item, barsPerYear: 8760 }))
    const barsRes = m.evaluatePortfolioRotation({ universe: barsOnly, ...opts })
    expect([barsRes.status, barsRes.summary.closedCount > 0]).toEqual(['ready', true])
    assertFinite(barsRes.summary.annualVol, 'barsRes.summary.annualVol')
    const rets = barsRes.equityCurve.slice(1).map((p, i) => p.equity / barsRes.equityCurve[i].equity - 1)
    const mean = rets.reduce((s, r) => s + r, 0) / rets.length
    const barStd = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1))
    expect(barsRes.summary.annualVol).toBeGreaterThan(barStd * Math.sqrt(8760) * 0.9)
    expect(barsRes.summary.annualVol).toBeCloseTo(res.summary.annualVol, 12)
    expect(barsRes.summary.totalNetReturn).toBeCloseTo(res.summary.totalNetReturn, 12)
  })
  it('tracks symbol attribution and cash utilization across intraday bars', async () => {
    const m = await requireRepoModule(ROT_ENGINE, 'F14')
    const universe = generateCryptoUniverse({ intervalMinutes: 60, count: 120 })
    expect(m.evaluatePortfolioRotation({ universe, maxSlots: 3, feeRate: 0.001 }).attribution.length).toBe(12)
  })
  it('loads intraday preset data in usePortfolioRotation without hardcoding -1d.csv', async () => {
    const rotMod = await requireRepoModule('src/composables/usePortfolioRotation.js', 'F14')
    const preMod = await requireRepoModule(ROT_PRESETS, 'F14')
    const preset = preMod.ROTATION_PRESETS.find((p) => p.interval && p.interval !== '1d')
    expect(preset).toBeDefined()
    const { csvText } = generateIntradayOhlcv({ intervalMinutes: 60, count: 60 })
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => csvText })
    vi.stubGlobal('fetch', fetchMock)
    const rot = rotMod.usePortfolioRotation({
      value: preset.symbols.map((symbol) => ({ symbol, label: symbol, market: '加密' })),
    })
    rot.setPreset(preset.id)
    await rot.runRotation()
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes(preset.interval))).toBe(true)
  })
})

describe('Tier 1 — F15: Workbench Store, Overlays & Reanchor State', () => {
  it('updates effectiveBarsPerYear when labStore switches activeInterval', async () => {
    createIsolatedPinia()
    vi.stubGlobal('fetch', vi.fn(createBinanceFetchMock({ symbol: 'BTCUSDT', intervalMinutes: 15, count: 40 }).fetchFn))
    const store = await openStore()
    await store.loadCustomCryptoPair('BTCUSDT', '15m')
    expect(store.activeInterval).toBe('15m')
    expect(store.effectiveBarsPerYear).toBe(35040)
  })
  it('exposes intraday Session VWAP, Maker ladder, and resonance toggles in useChartOverlays', async () => {
    const d = (await requireRepoModule('src/composables/useChartOverlays.js', 'F15')).CHART_OVERLAY_DEFAULTS
    expect('sessionVwap' in d || 'utc24hVwap' in d).toBe(true)
    expect('makerLadder' in d).toBe(true)
    expect('resonanceOverlay' in d || 'lpGammaResonance' in d).toBe(true)
  })
  it('recomputes market, formulaPath, and chartStrategy when setCursorIndex reanchors observation', async () => {
    createIsolatedPinia()
    const store = await openStore()
    await importRowsToStore(store, rows15(90, 'pin-sniper'))
    store.setCursorIndex(50)
    const date50 = store.observationDate
    store.setCursorIndex(85)
    expect(store.observationDate).not.toBe(date50)
    expect(store.activeRows.length).toBe(86)
    expect(store.effectiveBarsPerYear).toBe(35040)
  })
  it('switches among the 3 intraday strategies and exposes HUD report in labStore', async () => {
    createIsolatedPinia()
    const store = await openStore()
    await importRowsToStore(store, rows15(90))
    for (const id of ['intraday-pin-sniper', 'session-squeeze-breakout', 'intraday-lp-hybrid']) {
      store.setChartStrategy(id)
      expect(store.chartStrategy.strategyId).toBe(id)
    }
  })
  it('computes intradayMicrostructure session classification and VWAPs in labStore', async () => {
    createIsolatedPinia()
    const store = await openStore()
    await importRowsToStore(store, generateIntradayOhlcv({ intervalMinutes: 60, count: 48 }).rows, 'BTCUSDT-1h')
    expect(store.source?.symbol).toBe('BTCUSDT')
    expect(store.source?.market).toBe('加密')
    expect(store.effectiveBarsPerYear).toBe(8760)
    expect(requireExport(store, 'intradayMicrostructure', 'F15').at(-1).sessionId).toBeTruthy()
  })
})

describe('Tier 1 — F16: Standalone 3D & Animated Formula Studio Queries', () => {
  it('registers FORMULA_STUDIO surface and resolves ?view=formula-studio', async () => {
    const m = await requireRepoModule('src/composables/useAppSurface.js', 'F16')
    expect(m.APP_SURFACES.FORMULA_STUDIO).toBe('formula-studio')
    expect(m.resolveSurfaceFromLocation({ pathname: '/', search: '?view=formula-studio' })).toBe('formula-studio')
  })
  it('builds real-data-driven 3D GetDelta, V(P), and V"(P) surface mesh via formulaStudioQuery', async () => {
    const build = await requireApi(STUDIO, 'buildFormulaStudioState', 'F16')
    const studio = studioAt(build, rows15(96), 95)
    assertFinite(studio.surface3d.grid[0][0].value, 'V(P)')
    assertFinite(studio.surface3d.grid[0][0].curvature, 'V"(P)')
  })
  it('updates 3D surface baseline reactively when cursor or interval changes', async () => {
    const build = await requireApi(STUDIO, 'buildFormulaStudioState', 'F16')
    const rows = rows15(96, 'uptrend')
    expect(studioAt(build, rows, 95).baseline.markPrice).not.toBe(studioAt(build, rows, 40).baseline.markPrice)
  })
  it('emits bar-by-bar real-path playback frames with AR(1) q=0.68 vs q->1 and ladder diagnostics', async () => {
    const build = await requireApi(STUDIO, 'buildFormulaStudioState', 'F16')
    const studio = studioAt(build, rows15(80, 'pin-sniper'), 79)
    expect(studio.playbackFrames.length).toBe(80)
    expect(studio.playbackFrames.at(-1).finiteRecoveryHorizon).toBeDefined()
  })
  it('supports parameter delta tuning over real baseline with clean reset equivalence', async () => {
    const build = await requireApi(STUDIO, 'buildFormulaStudioState', 'F16')
    const rows = rows15(80)
    const base = studioAt(build, rows, 79, { ivDelta: 0 })
    const tuned = studioAt(build, rows, 79, { ivDelta: 0.25 })
    const reset = studioAt(build, rows, 79, { ivDelta: 0 })
    expect(tuned.surface3d.deltaBand.long.high).toBeGreaterThan(base.surface3d.deltaBand.long.high)
    expect(reset.surface3d.deltaBand.long.high).toBeCloseTo(base.surface3d.deltaBand.long.high, 12)
  })
})
