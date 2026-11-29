import { afterEach, describe, expect, it } from 'vitest'
import {
  assertCausalPrefixEqual,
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

const feeGate = (fn, expectedEntryPrice, targetPrice, stopPrice) =>
  fn({ expectedEntryPrice, targetPrice, stopPrice, side: 'buy', roundtripFeeRate: 0.001 })
const resAt = (fn, deltaLow, extra = {}) => fn({ currentPrice: 2060, deltaLow, ...extra })

afterEach(() => {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.clear()
  }
})

describe('Tier 2 — F9 Boundaries: Fee Barrier, R/R, Stop & Sizing Guards', () => {
  it('enforces exact 5.9x vs 6.0x f_roundtrip gross edge BVA boundary even when R/R >= 1.6', async () => {
    const gate = await requireApi(LADDER, 'evaluateFeeBarrier', 'F9-B1')
    const fail = feeGate(gate, 1000, 1005.9, 997)
    const pass = feeGate(gate, 1000, 1006, 997)
    expect([fail.feeBarrierPassed, fail.rewardRiskPassed, fail.passed]).toEqual([false, true, false])
    expect([pass.feeBarrierPassed, pass.rewardRiskPassed, pass.passed]).toEqual([true, true, true])
  })
  it('enforces exact R/R = 1.59 (rejected) vs 1.60 (accepted) BVA boundary when gross edge >= 6*f', async () => {
    const gate = await requireApi(LADDER, 'evaluateFeeBarrier', 'F9-B2')
    const fail = feeGate(gate, 100, 107.95, 95)
    const pass = feeGate(gate, 100, 108, 95)
    expect([fail.feeBarrierPassed, fail.rewardRiskPassed, fail.passed]).toEqual([true, false, false])
    expect([pass.feeBarrierPassed, pass.rewardRiskPassed, pass.passed]).toEqual([true, true, true])
  })
  it('returns null from resolveMakerLadderEntry when bar t+1 hits stopPrice (stop-first)', async () => {
    const m = await requireRepoModule(LADDER, 'F9-B3')
    const bar = { date: '2026-03-01T01:00:00.000Z', open: 59800, high: 60000, low: 58500, close: 59500 }
    expect(m.resolveMakerLadderEntry({ signal: PIN_SIGNAL_BASE, row: bar, index: 11, feeRate: 0.001 })).toBeNull()
  })
  it('returns null from resolveMakerLadderEntry when bar t+1 never reaches top rung', async () => {
    const m = await requireRepoModule(LADDER, 'F9-B4')
    const bar = { date: '2026-03-01T01:00:00.000Z', open: 60100, high: 60500, low: 60050, close: 60400 }
    expect(m.resolveMakerLadderEntry({ signal: PIN_SIGNAL_BASE, row: bar, index: 11, feeRate: 0.001 })).toBeNull()
  })
  it('scales constant risk-budget weight inversely with stop distance, caps at <= 1, and clamps directional stops', async () => {
    const m = await requireRepoModule(LADDER, 'F9-B5')
    const clamp = (side, candidateStop) =>
      m.clampStopPrice({ side, entryPrice: 100, candidateStop, maxRiskDistance: 0.08 })
    const riskW = (stopPrice) =>
      m.computeConstantRiskWeight({ riskBudget: 0.04, entryPrice: 100, stopPrice, maxWeight: 1 })
    expect(clamp('buy', 80)).toBeCloseTo(92, 9)
    expect(clamp('sell', 120)).toBeCloseTo(108, 9)
    expect(riskW(98)).toBe(1)
    expect(riskW(90)).toBeCloseTo(0.4, 9)
    const base = { ...PIN_SIGNAL_BASE, signalClose: 100, targetPrice: 120, atr: 0.02 }
    const bar = { date: '2026-03-01T01:00:00.000Z', open: 99.8, high: 101, low: 97, close: 100 }
    const fill = (stopPrice) =>
      m.resolveMakerLadderEntry({
        signal: { ...base, stopPrice },
        row: bar,
        index: 5,
        feeRate: 0.001,
        riskBudget: 0.04,
      })
    const tight = fill(95)
    expect(tight.positionWeight).toBeLessThanOrEqual(1)
    expect(tight.positionWeight).toBeGreaterThan(fill(90).positionWeight)
  })
})

describe('Tier 2 — F10 Boundaries: Resonance Degeneracies & Causality', () => {
  it('returns no-resonance safely for non-positive or NaN deltaLow or currentPrice', async () => {
    const analyzeRes = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'F10-B1')
    const impactOverlay = buildMockImpactOverlayNodes({ targetPrice: 2000 })
    expect(resAt(analyzeRes, 0, { impactOverlay }).hasResonance).toBe(false)
    expect(resAt(analyzeRes, Number.NaN, { impactOverlay }).hasResonance).toBe(false)
    expect(analyzeRes({ currentPrice: 0, deltaLow: 2000, impactOverlay }).status).toBe('missing-input')
  })
  it('handles empty, null, or malformed wall inputs gracefully', async () => {
    const analyzeRes = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'F10-B2')
    expect(resAt(analyzeRes, 2000, { impactOverlay: null, lpWalls: null }).status).toBe('no-wall-data')
    expect(
      resAt(analyzeRes, 2000, { lpWalls: [{ price: -1 }], gammaWalls: [{ price: Number.NaN }] }).hasResonance,
    ).toBe(false)
  })
  it('ignores zero-intensity and Burn-only walls when evaluating resonance', async () => {
    const analyzeRes = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'F10-B3')
    const zeroNodes = buildMockImpactOverlayNodes({ targetPrice: 2000, lpIntensity: 0, gammaIntensity: 0 })
    expect(resAt(analyzeRes, 2000, { impactOverlay: zeroNodes }).hasResonance).toBe(false)
    const burnRes = resAt(analyzeRes, 2000, {
      impactOverlay: { nodes: [{ id: 'lp:Burn:1', kind: 'lp', action: 'Burn', price: 2000, intensity: 1 }] },
    })
    expect([burnRes.hasResonance, burnRes.burnNodesCount]).toEqual([false, 1])
  })
  it('enforces causal availability timestamp filter (ignores future impact snapshots)', async () => {
    const analyzeRes = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'F10-B4')
    const { rows } = generateIntradayOhlcv({ symbol: 'ETHUSDT', intervalMinutes: 15, count: 6, basePrice: 2000 })
    const { lp, options } = buildMockImpactBundles({ availableAt: '2026-03-01T00:30:00.000Z', strikePrice: 2000 })
    const source = { symbol: 'ETHUSDT', interval: '15m', timeframe: '15m' }
    const stamped = rows.map((r) => ({ ...r, completedAt: r.timestamp + 15 * 60_000 }))
    const base = { lpReport: lp, optionsReport: options, source }
    expect(resAt(analyzeRes, 2001, { ...base, rows: stamped.slice(0, 1) }).hasResonance).toBe(false)
    expect(resAt(analyzeRes, 2001, { ...base, rows: stamped }).hasResonance).toBe(true)
  })
  it('always marks resonance output with executionAuthority: none', async () => {
    const analyzeRes = await requireApi(RESONANCE, 'analyzeIntradayResonance', 'F10-B5')
    const overlay = buildMockImpactOverlayNodes({ targetPrice: 2000 })
    expect(resAt(analyzeRes, 2000, { impactOverlay: overlay }).executionAuthority).toBe('none')
    expect(analyzeRes({ currentPrice: 0, deltaLow: 2000 }).executionAuthority).toBe('none')
  })
})

describe('Tier 2 — F11 Boundaries: intraday-pin-sniper Waterfall & Causality', () => {
  it('blocks long pin-sniper knife-catching during sustained waterfall collapse', async () => {
    const m = await requireRepoModule(ENGINE, 'F11-B1')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 120, pattern: 'waterfall' })
    const report = m.evaluateChartStrategy({ strategyId: 'intraday-pin-sniper', rows, tradingDaysPerYear: 35040 })
    expect(report.strategyId).toBe('intraday-pin-sniper')
    expect(report.active).toBe(true)
    expect(report.trades).toEqual([])
  })
  it('rejects pin-sniper plan when AR(1) rho falls outside (0.15, 0.92)', async () => {
    const buildPin = await requireApi(SIGNALS, 'buildPinSniperTradePlan', 'F11-B2')
    expect(
      buildPin({ signalClose: 58200, sessionVwap: 60000, deltaLow: 58500, halfLifeBars: 5, stopPrice: 57500, rho: 0.1 })
        .eligible,
    ).toBe(false)
    expect(
      buildPin({
        signalClose: 58200,
        sessionVwap: 60000,
        deltaLow: 58500,
        halfLifeBars: 5,
        stopPrice: 57500,
        rho: 0.96,
      }).eligible,
    ).toBe(false)
  })
  it('enforces strict causal prefix invariance on intraday-pin-sniper strategyPath', async () => {
    const m = await requireRepoModule(ENGINE, 'F11-B3')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 160, pattern: 'pin-sniper' })
    const prefix = m.evaluateChartStrategy({
      strategyId: 'intraday-pin-sniper',
      rows: rows.slice(0, 100),
      tradingDaysPerYear: 35040,
    })
    const mut = rows.map((r, i) => (i >= 100 ? { ...r, close: r.close * 1.6, high: r.high * 1.65 } : r))
    assertCausalPrefixEqual(
      prefix.strategyPath,
      m.evaluateChartStrategy({ strategyId: 'intraday-pin-sniper', rows: mut, tradingDaysPerYear: 35040 }).strategyPath,
      100,
      'pin-sniper-prefix',
    )
  })
  it('enforces 38% profit lock fraction after 68% target progress (forbids 0% breakeven washout)', async () => {
    const buildPin = await requireApi(SIGNALS, 'buildPinSniperTradePlan', 'F11-B4')
    const plan = buildPin({
      signalClose: 58200,
      sessionVwap: 60000,
      deltaLow: 58500,
      halfLifeBars: 5,
      stopPrice: 57500,
      feeRate: 0.001,
    })
    expect(plan.ratchetLockFraction).toBeGreaterThanOrEqual(0.35)
    expect(plan.recoveryQuantile).toBeLessThan(1)
  })
  it('handles fewer than 10 bars gracefully without throwing', async () => {
    const m = await requireRepoModule(ENGINE, 'F11-B5')
    const report = m.evaluateChartStrategy({
      strategyId: 'intraday-pin-sniper',
      rows: generateIntradayOhlcv({ intervalMinutes: 15, count: 5 }).rows,
      tradingDaysPerYear: 35040,
    })
    expect(report.strategyId).toBe('intraday-pin-sniper')
    expect(report.active).toBe(false)
    expect(report.trades).toEqual([])
  })
})

describe('Tier 2 — F12 Boundaries: session-squeeze-breakout Gates & Causality', () => {
  it('rejects squeeze-breakout when slotVolumeRatio V_tilde < 1.6', async () => {
    const buildB = await requireApi(SIGNALS, 'buildSqueezeBreakoutPlan', 'F12-B1')
    expect(
      buildB({ signalClose: 61500, costLow: 60400, slotImpliedVolQuantile: 0.18, slotVolumeRatio: 1.2, feeRate: 0.001 })
        .eligible,
    ).toBe(false)
  })
  it('rejects squeeze-breakout when same-slot implied vol quantile > 25%', async () => {
    const buildB = await requireApi(SIGNALS, 'buildSqueezeBreakoutPlan', 'F12-B2')
    expect(
      buildB({ signalClose: 61500, costLow: 60400, slotImpliedVolQuantile: 0.45, slotVolumeRatio: 2.1, feeRate: 0.001 })
        .eligible,
    ).toBe(false)
  })
  it('enforces strict causal prefix invariance on session-squeeze-breakout strategyPath', async () => {
    const m = await requireRepoModule(ENGINE, 'F12-B3')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 160, pattern: 'squeeze-breakout' })
    const prefix = m.evaluateChartStrategy({
      strategyId: 'session-squeeze-breakout',
      rows: rows.slice(0, 100),
      tradingDaysPerYear: 35040,
    })
    const mut = rows.map((r, i) => (i >= 100 ? { ...r, close: r.close * 0.7, volume: r.volume * 10 } : r))
    assertCausalPrefixEqual(
      prefix.strategyPath,
      m.evaluateChartStrategy({ strategyId: 'session-squeeze-breakout', rows: mut, tradingDaysPerYear: 35040 })
        .strategyPath,
      100,
      'squeeze-breakout-prefix',
    )
  })
  it('does not trigger breakeven trail lock before > 2.5R unrealized gain', async () => {
    const m = await requireRepoModule(LADDER, 'F12-B4')
    const trade = {
      leg: 'session-squeeze-breakout',
      entryIndex: 10,
      entryPrice: 100,
      stopPrice: 98,
      targetPrice: null,
      trailMode: 'uncapped-cost-low-close',
      ratchetTrigger: 105.2,
      horizonSessions: 24,
      feeDrag: 0.001,
      breakevenLocked: false,
    }
    m.checkSpotExit(
      trade,
      { date: '2026-03-01T05:00:00.000Z', open: 102, high: 103, low: 101, close: 102.5 },
      { costLow: 97 },
      11,
    )
    expect(trade.breakevenLocked).toBe(false)
  })
  it('holds non-flat strong trend above costLow when settlement decay check runs', async () => {
    const decayExit = await requireApi(SIGNALS, 'shouldExitPreSettlementDecay', 'F12-B5')
    expect(
      decayExit({ entryPrice: 60000, currentClose: 62000, atr: 350, minutesToSettlement: 10, momentum: 0.012 }),
    ).toBe(false)
  })
})

describe('Tier 2 — F13 Boundaries: intraday-lp-hybrid 1.15x Bleed & Anchor Gates', () => {
  it('refuses LP deployment when netCarry <= 1.15 * curvatureBleed', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F13-B1')
    expect(
      decide({ ...LP_HYBRID_BASE, feeCarryPerBar: 0.00018, fundingCarryPerBar: 0.00002, curvatureBleedPerBar: 0.0002 })
        .mode,
    ).not.toBe('lp-carry')
  })
  it('refuses LP deployment when dual anchors diverge beyond convergence threshold', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F13-B2')
    expect(decide({ ...LP_HYBRID_BASE, funding8hVwap: 3180 }).mode).not.toBe('lp-carry')
  })
  it('enforces strict causal prefix invariance on intraday-lp-hybrid strategyPath', async () => {
    const m = await requireRepoModule(ENGINE, 'F13-B3')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 140, pattern: 'lp-range' })
    const prefix = m.evaluateChartStrategy({
      strategyId: 'intraday-lp-hybrid',
      rows: rows.slice(0, 90),
      tradingDaysPerYear: 35040,
    })
    const mut = rows.map((r, i) => (i >= 90 ? { ...r, close: r.close * 1.45, high: r.high * 1.5 } : r))
    assertCausalPrefixEqual(
      prefix.strategyPath,
      m.evaluateChartStrategy({ strategyId: 'intraday-lp-hybrid', rows: mut, tradingDaysPerYear: 35040 }).strategyPath,
      90,
      'lp-hybrid-prefix',
    )
  })
  it('withdraws LP immediately upon upward breakout even if carry exceeds 1.15x bleed', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F13-B4')
    expect(
      decide({
        ...LP_HYBRID_BASE,
        markPrice: 3120,
        feeCarryPerBar: 0.001,
        curvatureBleedPerBar: 0.0001,
        currentlyInLp: true,
      }).withdrawLp,
    ).toBe(true)
  })
  it('handles zero curvatureBleed safely without Infinity or NaN', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F13-B5')
    const state = decide({ ...LP_HYBRID_BASE, fundingCarryPerBar: 0, curvatureBleedPerBar: 0 })
    expect(Number.isNaN(state.carryToBleedRatio ?? 0)).toBe(false)
  })
})

describe('Tier 2 — F14 Boundaries: Intraday Rotation Causality & Edge Rejection', () => {
  it('handles empty or short universe (< 25 bars) cleanly without throwing', async () => {
    const m = await requireRepoModule(ROT_ENGINE, 'F14-B1')
    const res = m.evaluatePortfolioRotation({
      universe: generateCryptoUniverse({ intervalMinutes: 60, count: 10 }),
      maxSlots: 3,
    })
    expect(res.status).toBe('empty')
    expect(res.equityCurve).toEqual([])
  })
  it('gives non-positive score when expectedUpside <= 2 * feeRate', async () => {
    const m = await requireRepoModule(ROT_PRESETS, 'F14-B2')
    expect(
      m.scoreRotationCandidate({ signalClose: 100, targetPrice: 100.15, horizonSessions: 8 }, 0.001),
    ).toBeLessThanOrEqual(0)
  })
  it('enforces strict causal prefix invariance on multi-symbol intraday rotation equityCurve', async () => {
    const m = await requireRepoModule(ROT_ENGINE, 'F14-B3')
    const u = generateCryptoUniverse({ intervalMinutes: 60, count: 120 })
    const rPrefix = m.evaluatePortfolioRotation({
      universe: u.map((x) => ({ ...x, rows: x.rows.slice(0, 80) })),
      maxSlots: 3,
      feeRate: 0.001,
    })
    const rFull = m.evaluatePortfolioRotation({
      universe: u.map((x) => ({
        ...x,
        rows: x.rows.map((r, i) => (i >= 80 ? { ...r, close: r.close * 1.5, high: r.high * 1.55 } : r)),
      })),
      maxSlots: 3,
      feeRate: 0.001,
    })
    assertCausalPrefixEqual(rPrefix.equityCurve, rFull.equityCurve, rPrefix.equityCurve.length, 'rotation-prefix')
  })
  it('never exceeds maxSlots concurrent positions across intraday rotation', async () => {
    const m = await requireRepoModule(ROT_ENGINE, 'F14-B4')
    const res = m.evaluatePortfolioRotation({
      universe: generateCryptoUniverse({ intervalMinutes: 60, count: 120 }),
      maxSlots: 2,
      feeRate: 0.001,
    })
    expect(res.equityCurve.length).toBeGreaterThan(0)
    for (const pt of res.equityCurve) {
      expect(Number.isFinite(pt.activeSlots)).toBe(true)
      expect(pt.activeSlots).toBeLessThanOrEqual(2)
    }
  })
  it('preserves existing daily rotation presets without regression', async () => {
    const m = await requireRepoModule(ROT_PRESETS, 'F14-B5')
    for (const id of ['global-flagship', 'crypto-majors', 'us-tech-leaders', 'cn-hk-growth'])
      expect(m.ROTATION_PRESETS.some((p) => p.id === id)).toBe(true)
  })
})

describe('Tier 2 — F15 Boundaries: Store Guards, Clamping & Legacy Equity Preservation', () => {
  it('falls back to off on unknown strategy ID via normalizeChartStrategyId', async () => {
    const m = await requireRepoModule(ENGINE, 'F15-B1')
    expect(m.normalizeChartStrategyId('non-existent-strategy')).toBe('off')
  })
  it('rejects invalid intradayInterval cleanly without corrupting activeInterval', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule('src/stores/labStore.js', 'F15-B2')).useLabStore()
    const before = store.activeInterval
    expect(await requireExport(store, 'setIntradayInterval', 'F15-B2')('999x')).toBeNull()
    expect(store.activeInterval).toBe(before)
  })
  it('clamps out-of-range setCursorIndex cleanly inside [0, rows.length - 1]', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule('src/stores/labStore.js', 'F15-B3')).useLabStore()
    await importRowsToStore(store, generateIntradayOhlcv({ intervalMinutes: 15, count: 30 }).rows)
    store.setCursorIndex(-10)
    expect(store.cursor).toBe(0)
    store.setCursorIndex(9999)
    expect(store.cursor).toBe(29)
  })
  it('recovers safely when localStorage contains corrupt overlay JSON', async () => {
    window.localStorage.setItem('lab.chartOverlays.v13', '{broken-json')
    expect(
      (await requireRepoModule('src/composables/useChartOverlays.js', 'F15-B4')).useChartOverlays().priceBands,
    ).toBe(true)
  })
  it('preserves CN/HK/US daily effectiveTdpy when switching away from crypto intraday', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule('src/stores/labStore.js', 'F15-B5')).useLabStore()
    await store.selectSample({
      id: '600519',
      symbol: '600519',
      label: '贵州茅台',
      market: 'A股',
      interval: '1日',
      url: '/data/600519-1d.csv',
    })
    expect(store.effectiveTdpy).toBe(242)
    expect(store.effectiveBarsPerYear).toBe(242)
  })
})

describe('Tier 2 — F16 Boundaries: 3D Formula Studio Routing & Input Guards', () => {
  it('defaults unknown ?view=... query values back to workbench surface', async () => {
    const m = await requireRepoModule('src/composables/useAppSurface.js', 'F16-B1')
    expect(m.resolveSurfaceFromLocation({ pathname: '/', search: '?view=unknown-page' })).toBe(m.APP_SURFACES.WORKBENCH)
  })
  it('handles insufficient rows (< 5) gracefully in formulaStudioQuery without NaN mesh output', async () => {
    const build = await requireApi(STUDIO, 'buildFormulaStudioState', 'F16-B2')
    expect(
      build({
        rows: generateIntradayOhlcv({ intervalMinutes: 15, count: 3 }).rows,
        tradingDaysPerYear: 35040,
        cursor: 2,
      }).status,
    ).toMatch(/empty|insufficient|unavailable/i)
  })
  it('clamps extreme ivDelta / horizonDelta tuning so wave < 1 never produces NaN', async () => {
    const build = await requireApi(STUDIO, 'buildFormulaStudioState', 'F16-B3')
    const studio = build({
      rows: generateIntradayOhlcv({ intervalMinutes: 15, count: 80 }).rows,
      tradingDaysPerYear: 35040,
      cursor: 79,
      ivDelta: 50,
      horizonDelta: 50000,
    })
    expect(Number.isFinite(studio.surface3d.deltaBand.long.high)).toBe(true)
  })
  it('enforces causal prefix invariance on formulaStudioQuery playbackFrames', async () => {
    const build = await requireApi(STUDIO, 'buildFormulaStudioState', 'F16-B4')
    const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 90 })
    const sPrefix = build({ rows: rows.slice(0, 60), tradingDaysPerYear: 35040, cursor: 59 })
    const sFull = build({
      rows: rows.map((r, i) => (i >= 60 ? { ...r, close: r.close * 1.8 } : r)),
      tradingDaysPerYear: 35040,
      cursor: 59,
    })
    assertCausalPrefixEqual(sPrefix.playbackFrames, sFull.playbackFrames, 60, 'studio-playback-prefix')
  })
  it('removes ?view=formula-studio from URL when navigating back to workbench', async () => {
    const m = await requireRepoModule('src/composables/useAppSurface.js', 'F16-B5')
    window.history.replaceState({}, '', '/?view=formula-studio')
    const { surface, navigateSurface } = m.useAppSurface()
    navigateSurface(m.APP_SURFACES.WORKBENCH)
    expect(surface.value).toBe(m.APP_SURFACES.WORKBENCH)
    expect(window.location.search).toBe('')
  })
})
