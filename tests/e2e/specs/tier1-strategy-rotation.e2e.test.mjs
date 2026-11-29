import { mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import {
  assertFinite,
  createIsolatedPinia,
  describeMilestone,
  probeM3AlignmentReady,
  requireApi,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  LEDGER_FIXTURES,
  LP_HYBRID_BASE,
  PIN_SIGNAL_BASE,
  SHORT_PIN_SIGNAL_BASE,
  generateCrashCorrelatedUniverse,
  generateCryptoUniverse,
  generateIntradayOhlcv,
  importRowsToStore,
} from '../helpers/e2eFixtures.mjs'

const COND_LADDER = 'src/domain/strategy-planning/conditionalLadderOptimizer.js'
const TAIL_WOODBURY = 'src/domain/formulas/tailWoodburyPrecision.js'
const FORMULA_PRD = 'src/domain/formula-research/formulaPrdCatalog.js'
const LADDER = 'src/domain/strategy-planning/makerLadderExecution.js'
const DIAG = 'src/domain/strategy-planning/orderLadderDiagnostics.js'
const ENGINE = 'src/domain/strategy-planning/chartStrategyEngine.js'
const HYBRID = 'src/domain/strategy-planning/intradayLpHybridEngine.js'
const ROT_ENGINE = 'src/domain/strategy-planning/portfolioRotationEngine.js'
const ROT_PRESETS = 'src/domain/strategy-planning/portfolioRotationPresets.js'

const M2_CONTRACTS = [COND_LADDER, TAIL_WOODBURY, FORMULA_PRD]
const m3Ready = await probeM3AlignmentReady()
const M3_CONTRACTS = [...M2_CONTRACTS, { ready: m3Ready }]
const rows15 = (count, pattern, extra = {}) =>
  generateIntradayOhlcv({ intervalMinutes: 15, count, pattern, ...extra }).rows

afterEach(() => {
  vi.restoreAllMocks()
})

describeMilestone('M2', 'Tier 1 — F8: Path-Conditional Optimal Ladder Weights', M2_CONTRACTS, () => {
  it('replaces hardcoded [0.25, 0.35, 0.40] with conditional expectation weights w_j*', async () => {
    const optimize = await requireApi(COND_LADDER, 'optimizeConditionalLadderWeights', 'F8')
    const res = optimize({
      side: 'buy',
      spotPrice: 60_000,
      rungs: [59_600, 59_100, 58_600],
      targetPrice: 61_500,
      stopPrice: 57_800,
      anchorPrice: 60_400,
      kappaP: 0.09,
      muA: 0,
      sigmaAnnual: 0.65,
      barsPerYear: 35040,
      fundingRate: 0.0001,
      feeRate: 0.0005,
      slippageRate: 0.0002,
    })
    expect(res.allBlocked).toBe(false)
    expect(res.normalizedWeights.length).toBe(3)
    const sum = res.normalizedWeights.reduce((s, w) => s + w, 0)
    expect(sum).toBeCloseTo(1, 8)
    expect(res.normalizedWeights).not.toEqual([0.25, 0.35, 0.4])
  })

  it('auto-zeros negative marginal expectation deep rungs (anti-waterfall Winner Curse)', async () => {
    const optimize = await requireApi(COND_LADDER, 'optimizeConditionalLadderWeights', 'F8')
    const res = optimize({
      side: 'buy',
      spotPrice: 60_000,
      rungs: [59_700, 58_900, 57_950],
      targetPrice: 61_000,
      stopPrice: 57_900,
      anchorPrice: 59_800,
      kappaP: 0.015,
      muA: -0.001,
      sigmaAnnual: 1.15,
      barsPerYear: 35040,
      fundingRate: -0.002,
      feeRate: 0.001,
      slippageRate: 0.0005,
    })
    expect(res.rungMetrics.some((m) => m.blocked && m.weight === 0)).toBe(true)
  })

  it('optimizes conditional ladder symmetrically for short setups', async () => {
    const optimize = await requireApi(COND_LADDER, 'optimizeConditionalLadderWeights', 'F8')
    const res = optimize({
      side: 'sell',
      spotPrice: 60_000,
      rungs: [60_400, 60_900, 61_400],
      targetPrice: 58_500,
      stopPrice: 62_200,
      anchorPrice: 59_600,
      kappaP: 0.09,
      muA: 0,
      sigmaAnnual: 0.65,
      barsPerYear: 35040,
      fundingRate: 0.0002,
      feeRate: 0.0005,
      slippageRate: 0.0002,
    })
    expect(res.normalizedWeights.length).toBe(3)
    expect(res.rungMetrics.every((m) => Number.isFinite(m.fillProb))).toBe(true)
  })

  it('surfaces OU conditional weights in orderLadderDiagnostics', async () => {
    const diagMod = await requireRepoModule(DIAG, 'F8')
    const costMod = await requireRepoModule('src/domain/market-data/cost.js', 'F8')
    const state = costMod.buildMarketState(rows15(90, 'damped-reversion'), { tradingDaysPerYear: 35040 })
    const spot = state.markPrice
    const diag = diagMod.evaluateOrderLadderDiagnostics({
      orders: [0.992, 0.985, 0.978].map((k) => ({
        price: spot * k,
        notional: 1000,
        side: 'buy',
        targetPrice: spot * 1.03,
      })),
      side: 'buy',
      markPrice: spot,
      stopPrice: spot * 0.96,
      targetPrice: spot * 1.03,
      anchorPrice: spot * 1.01,
      horizonSessions: 16,
      sigmaAnnual: state.yangZhangAnnualVol ?? 0.65,
      sigmaYzBar: state.yangZhangSigmaBar ?? 0.004,
      barsPerYear: 35040,
      kappaP: 0.08,
      muA: 0,
      roundtripFeeRate: 0.001,
    })
    expect(diag.status).toBe('ready')
    const weights = diag.orders.map((o) => o.makerWeight)
    expect(weights).not.toEqual([0.25, 0.35, 0.4])
    expect(weights.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 6)
    for (const order of diag.orders) {
      expect(order.passageMode).toBe('ou-absorbing-corridor')
      assertFinite(order.fillBeforeTargetProb, 'fillBeforeTargetProb')
      assertFinite(order.sqrtPassage?.fillBeforeTargetProb, 'sqrtPassage.fillBeforeTargetProb')
      assertFinite(order.medianSessionsToFill, 'medianSessionsToFill')
    }
    assertFinite(diag.markBarrierPassage?.uTargetProb, 'markBarrierPassage.uTargetProb')
  })
})

describeMilestone('M2', 'Tier 1 — F9-F10: Yang-Zhang Gap-Floor Sizing & Penetration Queue Fill', M2_CONTRACTS, () => {
  it('caps constant-risk sizing using kGap * sigmaYzBar + 2 * slippageRate floor', async () => {
    const m = await requireRepoModule(LADDER, 'F9')
    const wTight = m.computeConstantRiskWeight({
      riskBudget: 0.03,
      entryPrice: 100,
      stopPrice: 99.6,
      sigmaYzBar: 0.025,
      kGap: 2,
      slippageRate: 0.001,
      maxWeight: 1,
    })
    expect(wTight).toBeCloseTo(0.03 / (2 * 0.025 + 0.002), 8)
    expect(wTight).toBeLessThan(1)
  })

  it('enforces Math.max for buy stops and Math.min for sell stops', async () => {
    const m = await requireRepoModule(LADDER, 'F9')
    expect(m.clampStopPrice({ side: 'buy', entryPrice: 100, candidateStop: 96, maxRiskDistance: 0.025 })).toBeCloseTo(
      97.5,
      9,
    )
    expect(m.clampStopPrice({ side: 'sell', entryPrice: 100, candidateStop: 104, maxRiskDistance: 0.025 })).toBeCloseTo(
      102.5,
      9,
    )
  })

  it('computes continuous queue penetration fill from phi0=0.20 at touch to 1.0 at full wick', async () => {
    const m = await requireRepoModule(LADDER, 'F10')
    const fillFn = requireExport(m, 'computeQueuePenetrationFill', 'F10')
    const untouched = fillFn({
      side: 'buy',
      limitPrice: 99,
      bar: { open: 100, high: 101, low: 99.5, close: 100 },
      atrWick: 1,
      phi0: 0.2,
    })
    const exactTouch = fillFn({
      side: 'buy',
      limitPrice: 99,
      bar: { open: 100, high: 101, low: 99, close: 100 },
      atrWick: 1,
      phi0: 0.2,
    })
    const deepWick = fillFn({
      side: 'buy',
      limitPrice: 99,
      bar: { open: 100, high: 101, low: 97.5, close: 100 },
      atrWick: 1,
      phi0: 0.2,
    })
    expect(untouched).toBe(0)
    expect(exactTouch).toBeCloseTo(0.2, 6)
    expect(deepWick).toBeGreaterThan(exactTouch)
    expect(deepWick).toBeLessThanOrEqual(1)
  })

  it('resolves symmetric sell-side penetration fill on upper wicks', async () => {
    const m = await requireRepoModule(LADDER, 'F10')
    const fillFn = requireExport(m, 'computeQueuePenetrationFill', 'F10')
    const touch = fillFn({
      side: 'sell',
      limitPrice: 101,
      bar: { open: 100, high: 101, low: 99.5, close: 100 },
      atrWick: 1,
      phi0: 0.2,
    })
    const deep = fillFn({
      side: 'sell',
      limitPrice: 101,
      bar: { open: 100, high: 102.5, low: 99.5, close: 100 },
      atrWick: 1,
      phi0: 0.2,
    })
    expect(touch).toBeCloseTo(0.2, 6)
    expect(deep).toBeGreaterThan(touch)
  })

  it('resolves maker ladder entry with Maker fee discount for both buy and sell signals', async () => {
    const m = await requireRepoModule(LADDER, 'F10')
    const buyFill = m.resolveMakerLadderEntry({
      signal: PIN_SIGNAL_BASE,
      row: { date: '2026-03-01T05:15:00.000Z', open: 59_950, high: 60_200, low: 59_000, close: 59_800 },
      index: 21,
      feeRate: 0.001,
    })
    const sellFill = m.resolveMakerLadderEntry({
      signal: SHORT_PIN_SIGNAL_BASE,
      row: { date: '2026-03-01T05:15:00.000Z', open: 60_050, high: 61_000, low: 59_800, close: 60_200 },
      index: 21,
      feeRate: 0.001,
    })
    expect(buyFill.positionWeight).toBeGreaterThan(0)
    expect(sellFill.positionWeight).toBeGreaterThan(0)
  })
})

describeMilestone('M2', 'Tier 1 — F11-F12: Dual Physical Ledgers & Long/Short Mirror Symmetry', M2_CONTRACTS, () => {
  it('evaluates cex-perp-mm ledger with real spread + funding cashflow and zero Uniswap pool fees', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F11')
    const state = decide({ ...LP_HYBRID_BASE, ...LEDGER_FIXTURES.cexPerpMm })
    expect(state.ledgerMode).toBe('cex-perp-mm')
    assertFinite(state.spreadCapture ?? state.netCarryPerBar, 'cex netCarryPerBar')
    expect(state.poolFeeCarry ?? 0).toBe(0)
  })

  it('evaluates onchain-v3-hedged ledger with exactJumpBleed + hedge taker + gas friction', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F11')
    const state = decide({ ...LP_HYBRID_BASE, ...LEDGER_FIXTURES.onchainV3Hedged })
    expect(state.ledgerMode).toBe('onchain-v3-hedged')
    assertFinite(state.netCarryPerBar, 'onchain netCarryPerBar')
  })

  it('triggers bidirectional intraday-pin-sniper (long on panic drop, short on euphoria spike)', async () => {
    const m = await requireRepoModule(ENGINE, 'F12')
    const longReport = m.evaluateChartStrategy({
      strategyId: 'intraday-pin-sniper',
      rows: rows15(160, 'pin-sniper'),
      tradingDaysPerYear: 35040,
    })
    const shortReport = m.evaluateChartStrategy({
      strategyId: 'intraday-pin-sniper',
      rows: rows15(160, 'short-pin-sniper'),
      tradingDaysPerYear: 35040,
    })
    const hasSide = (rep, targetSide) =>
      [...rep.trades, ...(rep.activePosition ? [rep.activePosition] : [])].some((t) => t.side === targetSide) ||
      rep.latestSignal?.side === targetSide
    expect(hasSide(longReport, 'buy')).toBe(true)
    expect(hasSide(shortReport, 'sell')).toBe(true)
  })

  it('triggers bidirectional session-squeeze-breakout (long upside & short downside with Math.min stop)', async () => {
    const m = await requireRepoModule(ENGINE, 'F12')
    const up = m.evaluateChartStrategy({
      strategyId: 'session-squeeze-breakout',
      rows: rows15(180, 'squeeze-breakout'),
      tradingDaysPerYear: 35040,
    })
    const down = m.evaluateChartStrategy({
      strategyId: 'session-squeeze-breakout',
      rows: rows15(180, 'downside-squeeze'),
      tradingDaysPerYear: 35040,
    })
    expect(up.trades.length + (up.activePosition ? 1 : 0)).toBeGreaterThan(0)
    const shortTrades = [...down.trades, ...(down.activePosition ? [down.activePosition] : [])].filter(
      (t) => t.side === 'sell',
    )
    expect(shortTrades.length).toBeGreaterThan(0)
    for (const t of shortTrades) {
      expect(t.initialStop ?? t.stopPrice).toBeGreaterThan(t.entryPrice)
      if (t.breakevenLocked && Number.isFinite(t.initialStop)) {
        expect(t.stopPrice).toBeLessThanOrEqual(t.initialStop)
      }
    }
  })

  it('transitions intraday-lp-hybrid symmetrically on upward & downward breakouts', async () => {
    const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F12')
    const upBreak = decide({ ...LP_HYBRID_BASE, markPrice: 3120, currentlyInLp: true })
    const downBreak = decide({ ...LP_HYBRID_BASE, markPrice: 2880, currentlyInLp: true })
    expect(upBreak.withdrawLp).toBe(true)
    expect(downBreak.withdrawLp).toBe(true)
  })
})

describeMilestone('M2', 'Tier 1 — F13 & F13B: Tail Woodbury Precision & Formula PRD Catalog', M2_CONTRACTS, () => {
  it('computes tail-aware Woodbury precision matrix and penalizes high crash-beta symbols', async () => {
    const solveTail = await requireApi(TAIL_WOODBURY, 'solveTailAwareWoodburyPrecision', 'F13')
    const { symbolList, marketReturns, returnsMatrix, sigmaYzMarket } = generateCrashCorrelatedUniverse()
    const out = solveTail({ returnsMatrix, symbolList, marketReturns, sigmaYzMarket, tailThresholdSigma: 1.0 })
    expect(out.crashFrameCount).toBeGreaterThanOrEqual(3)
    expect(out.penaltyAppliedSymbols.length).toBeGreaterThan(0)
    expect(out.tailBetaMap[symbolList[0]]).toBeGreaterThan(out.tailBetaMap[symbolList[11]])
  })

  it('surfaces woodburyDiagnostics in evaluatePortfolioRotation and supports 12-coin intraday presets', async () => {
    const rot = await requireRepoModule(ROT_ENGINE, 'F13')
    const pre = await requireRepoModule(ROT_PRESETS, 'F13')
    expect(pre.ROTATION_PRESETS.some((p) => p.interval && p.interval !== '1d' && p.market === '加密')).toBe(true)
    const res = rot.evaluatePortfolioRotation({
      universe: generateCryptoUniverse({ intervalMinutes: 60, count: 120 }),
      maxSlots: 4,
      feeRate: 0.001,
    })
    expect(res.status).toBe('ready')
    expect(res.woodburyDiagnostics).toBeDefined()
    expect(res.woodburyDiagnostics.tailBetaMap).toBeTypeOf('object')
    expect(Object.keys(res.woodburyDiagnostics.tailBetaMap).length).toBeGreaterThan(0)
    expect(Number.isInteger(res.woodburyDiagnostics.crashFrameCount)).toBe(true)
    expect(Array.isArray(res.woodburyDiagnostics.penaltyAppliedSymbols)).toBe(true)
  })

  it('evaluates all 8 Formula PRD specs with background, scenarios, counterparties & perspectives', async () => {
    const prdMod = await requireRepoModule(FORMULA_PRD, 'F13B')
    expect(prdMod.FORMULA_PRD_IDS.length).toBeGreaterThanOrEqual(8)
    const all = prdMod.evaluateAllFormulaPrds({
      markPrice: 60_000,
      anchorPrice: 60_400,
      iv: 0.68,
      kappaP: 0.08,
      fundingRate: 0.00015,
      ledgerMode: 'cex-perp-mm',
    })
    expect(Array.isArray(all)).toBe(true)
    expect(all.length).toBeGreaterThanOrEqual(8)
    for (const id of prdMod.FORMULA_PRD_IDS) {
      const item = all.find((x) => x.id === id)
      expect(item).toBeDefined()
      expect(item.background).toBeTruthy()
      expect(item.scenarios?.whenToUse).toBeTruthy()
      expect(item.scenarios?.whenForbidden).toBeTruthy()
      expect(item.counterparties?.subject).toBeTruthy()
      expect(item.counterparties?.object).toBeTruthy()
      expect(item.perspectives.length).toBeGreaterThanOrEqual(2)
    }
  })

  it('flips live pnlSign / tacticalVerdict / surfacePolarity when switching PRD perspective', async () => {
    const prdMod = await requireRepoModule(FORMULA_PRD, 'F13B')
    const id = prdMod.FORMULA_PRD_IDS[1]
    const snap = { markPrice: 60_000, iv: 0.75, kappaP: 0.06 }
    const basePrd = prdMod.evaluateFormulaPrd(id, snap)
    const pA = prdMod.evaluateFormulaPrd(id, snap, basePrd.perspectives[0].id)
    const pB = prdMod.evaluateFormulaPrd(id, snap, basePrd.perspectives[1].id)
    expect(pA.activePerspectiveId).not.toBe(pB.activePerspectiveId)
    expect(pA.activePerspective.surfacePolarity).not.toBe(pB.activePerspective.surfacePolarity)
  })
})

describeMilestone('M3', 'Tier 1 — F14: Full Frontend & Research-Viz Zero-Legacy v2 Alignment', M3_CONTRACTS, () => {
  it('consumes turnover-ewma-invariant, yangZhangAnnualVol & renders Formula PRD tags in ComputeDrawer', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule('src/stores/labStore.js', 'F14')).useLabStore()
    await importRowsToStore(store, rows15(100, 'pin-sniper'))
    expect(store.market?.windowSpec?.mode).toBe('turnover-ewma-invariant')
    assertFinite(store.market?.yangZhangAnnualVol, 'store.market.yangZhangAnnualVol')
    const ComputeDrawer = (await requireRepoModule('src/components/ComputeDrawer.vue', 'F14')).default
    const wrapper = mount(ComputeDrawer, {
      props: {
        graph: store.graph,
        market: store.market,
        rows: store.activeRows,
        costPath: store.costPath,
        formulaPath: store.formulaPath,
        sourceLabel: store.sourceLabel,
        activeFormulaId: store.activeFormulaId,
        activeFormula: store.activeFormula,
        formulaPrds: store.formulaPrds,
      },
    })
    const text = wrapper.text()
    expect(text).toMatch(/背景/)
    expect(text).toMatch(/适用|禁区/)
    expect(text).toMatch(/主体|对手盘/)
    wrapper.unmount()
  })

  it('computes exponential non-null bands in formulaPath & formulaStudioSurface without MAX_WAVE clamp', async () => {
    const pathMod = await requireRepoModule('src/domain/formula-research/path/formulaPath.js', 'F14')
    const surfMod = await requireRepoModule('src/domain/formula-research/formulaStudioSurface.js', 'F14')
    const p = pathMod.buildFormulaPath(rows15(90, 'damped-reversion'), { tradingDaysPerYear: 35040, interval: '15m' })
    expect(p.at(-1)?.modelContext?.windowSpec?.mode).toBe('turnover-ewma-invariant')
    const surf = surfMod.buildFormulaStudioSurface({
      frame: { anchorPrice: 60_000, markPrice: 60_000, annualVol: 12, horizonBars: 365 },
      annualBars: 365,
    })
    expect(surf.waveClamped).toBe(false)
    expect(surf.deltaBand?.mode).toBe('exponential')
    assertFinite(surf.deltaBand?.long?.high, 'deltaBand.long.high')
  })

  it('preserves bidirectional side and dynamic weights without [0.25, 0.35, 0.4] in intradayChartOverlays', async () => {
    const ovMod = await requireRepoModule('src/domain/research-visualization/intradayChartOverlays.js', 'F14')
    const rows = rows15(30, 'short-pin-sniper')
    const res = ovMod.buildIntradayChartOverlays({
      rows,
      chartStrategy: {
        latestSignal: {
          side: 'sell',
          rungs: [
            { limitPrice: 60_400, weight: 0.55 },
            { limitPrice: 60_900, weight: 0.45 },
            { limitPrice: 61_400, weight: 0 },
          ],
        },
      },
    })
    expect(res.makerRungs[0]?.side).toBe('sell')
    expect(res.makerRungs.map((r) => r.weight)).not.toEqual([0.25, 0.35, 0.4])
  })

  it('evaluates live labStore snapshot across Formula PRD perspectives', async () => {
    createIsolatedPinia()
    const store = (await requireRepoModule('src/stores/labStore.js', 'F14')).useLabStore()
    const prdMod = await requireRepoModule(FORMULA_PRD, 'F14')
    await importRowsToStore(store, rows15(90, 'mean-reverting'))
    const all = prdMod.evaluateAllFormulaPrds({
      markPrice: store.market.markPrice,
      anchorPrice: store.market.costAnchor,
      iv: store.market.yangZhangAnnualVol,
      kappaP: 0.08,
      fundingRate: 0.0001,
      ledgerMode: 'cex-perp-mm',
    })
    expect(Object.keys(all).length).toBeGreaterThanOrEqual(8)
  })

  it('renders Woodbury tail diagnostics and bidirectional short trade badges in PortfolioRotationDialog', async () => {
    const Dlg = (await requireRepoModule('src/components/PortfolioRotationDialog.vue', 'F14')).default
    const wrapper = mount(Dlg, {
      props: {
        open: true,
        running: false,
        presets: [{ id: 'crypto-15m', shortLabel: '加密15m', label: '加密15m', interval: '15m', barsPerYear: 35040 }],
        presetId: 'crypto-15m',
        maxSlots: 5,
        useMakerLadder: true,
        result: {
          status: 'ready',
          maxSlots: 5,
          startDate: '2026-03-01T00:00:00.000Z',
          endDate: '2026-03-02T00:00:00.000Z',
          summary: {
            totalNetReturn: 0.08,
            benchmarkReturn: 0.02,
            cagr: 0.45,
            sharpe: 1.8,
            annualVol: 0.2,
            maxDrawdown: -0.04,
            calmar: 3.2,
            avgUtilization: 0.65,
            closedCount: 4,
            profitFactor: 2.1,
            winRate: 0.75,
            activeCount: 1,
          },
          equityCurve: [
            { date: '2026-03-01T00:00:00.000Z', equity: 1, benchmarkEquity: 1, utilization: 0.5 },
            { date: '2026-03-02T00:00:00.000Z', equity: 1.08, benchmarkEquity: 1.02, utilization: 0.7 },
          ],
          attribution: [{ symbol: 'ETHUSDT', trades: 2, wins: 2, netContribution: 0.05, active: false }],
          recentTrades: [
            {
              symbol: 'ETHUSDT',
              side: 'sell',
              legLabel: '摸顶空针',
              entryDate: '2026-03-01T08:00:00.000Z',
              exitDate: '2026-03-01T12:00:00.000Z',
              rawNetReturn: 0.03,
              heldSessions: 4,
              reason: 'target',
            },
          ],
          woodburyDiagnostics: {
            enabled: true,
            crashFrameCount: 3,
            penaltyAppliedSymbols: ['SOLUSDT'],
            tailBetaMap: { ETHUSDT: 1.1, SOLUSDT: 1.7 },
          },
        },
      },
    })
    const dlgText = wrapper.text()
    expect(dlgText).toMatch(/Woodbury|下尾|tail/i)
    const tbodyText = wrapper
      .findAll('.pr-table tbody')
      .map((b) => b.text())
      .join('\n')
    expect(tbodyText).toMatch(/做空|空头|SHORT|SELL/i)
    wrapper.unmount()
  })
})
