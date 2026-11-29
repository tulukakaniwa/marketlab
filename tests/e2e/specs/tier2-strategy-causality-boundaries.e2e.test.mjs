import { afterEach, expect, it } from 'vitest'
import {
  assertCausalPrefixEqual,
  createIsolatedPinia,
  describeMilestone,
  requireApi,
  requireExport,
  requireRepoModule,
} from '../helpers/contractLoader.mjs'
import {
  LEDGER_FIXTURES,
  LP_HYBRID_BASE,
  PIN_SIGNAL_BASE,
  generateCrashCorrelatedUniverse,
  generateCryptoUniverse,
  generateIntradayOhlcv,
  importRowsToStore,
} from '../helpers/e2eFixtures.mjs'

const COND_LADDER = 'src/domain/strategy-planning/conditionalLadderOptimizer.js'
const TAIL_WOODBURY = 'src/domain/formulas/tailWoodburyPrecision.js'
const FORMULA_PRD = 'src/domain/formula-research/formulaPrdCatalog.js'
const LADDER = 'src/domain/strategy-planning/makerLadderExecution.js'
const ENGINE = 'src/domain/strategy-planning/chartStrategyEngine.js'
const HYBRID = 'src/domain/strategy-planning/intradayLpHybridEngine.js'
const ROT_ENGINE = 'src/domain/strategy-planning/portfolioRotationEngine.js'

const M2_CONTRACTS = [COND_LADDER, TAIL_WOODBURY, FORMULA_PRD]

afterEach(() => {
  if (typeof window !== 'undefined' && window.localStorage) window.localStorage.clear()
})

describeMilestone('M2', 'Tier 2 — F8-F10 Boundaries: Zeroing, Gap-Floor Cap & Worst-Case Replay', M2_CONTRACTS, () => {
  it('zeros toxic negative-expectation rungs and blocks/fallbacks when all rungs have e_j <= 0', async () => {
    const optimize = await requireApi(COND_LADDER, 'optimizeConditionalLadderWeights', 'F8-B1')
    const allToxic = optimize({
      side: 'buy',
      spotPrice: 60_000,
      rungs: [59_900, 59_700, 59_500],
      targetPrice: 60_050,
      stopPrice: 59_000,
      anchorPrice: 59_200,
      kappaP: 0.005,
      muA: -0.002,
      sigmaAnnual: 1.4,
      barsPerYear: 35040,
      fundingRate: -0.003,
      feeRate: 0.002,
      slippageRate: 0.001,
    })
    expect(allToxic.allBlocked).toBe(true)
    expect(['blocked', 'right-side-confirmation']).toContain(allToxic.fallbackMode)
    expect(allToxic.weights.every((w) => w === 0)).toBe(true)
  })

  it('prevents tight-stop full leverage via Yang-Zhang sigmaYzBar gap floor', async () => {
    const m = await requireRepoModule(LADDER, 'F9-B1')
    const riskBudget = 0.04
    const uncappedTinyStop = m.computeConstantRiskWeight({
      riskBudget,
      entryPrice: 100,
      stopPrice: 99.9,
      sigmaYzBar: 0.03,
      kGap: 2,
      slippageRate: 0.001,
      maxWeight: 1,
    })
    expect(uncappedTinyStop).toBeLessThan(0.7)
    expect(uncappedTinyStop).toBeCloseTo(0.04 / (2 * 0.03 + 0.002), 8)
  })

  it('enforces exact 5.9x vs 6.0x fee barrier and R/R 1.59 vs 1.60 boundaries', async () => {
    const gate = await requireApi(LADDER, 'evaluateFeeBarrier', 'F9-B2')
    const fFail = gate({
      expectedEntryPrice: 1000,
      targetPrice: 1005.9,
      stopPrice: 997,
      side: 'buy',
      roundtripFeeRate: 0.001,
    })
    const fPass = gate({
      expectedEntryPrice: 1000,
      targetPrice: 1006,
      stopPrice: 997,
      side: 'buy',
      roundtripFeeRate: 0.001,
    })
    expect([fFail.feeBarrierPassed, fPass.feeBarrierPassed]).toEqual([false, true])
    const rrFail = gate({
      expectedEntryPrice: 100,
      targetPrice: 107.95,
      stopPrice: 95,
      side: 'buy',
      roundtripFeeRate: 0.001,
    })
    const rrPass = gate({
      expectedEntryPrice: 100,
      targetPrice: 108,
      stopPrice: 95,
      side: 'buy',
      roundtripFeeRate: 0.001,
    })
    expect([rrFail.rewardRiskPassed, rrPass.rewardRiskPassed]).toEqual([false, true])
  })

  it('enforces exact phi0 = 0.20 at zero penetration and scales smoothly to 1.0', async () => {
    const fillFn = await requireApi(LADDER, 'computeQueuePenetrationFill', 'F10-B1')
    expect(
      fillFn({
        side: 'buy',
        limitPrice: 100,
        bar: { open: 101, high: 102, low: 100.01, close: 101 },
        atrWick: 1,
        phi0: 0.2,
      }),
    ).toBe(0)
    expect(
      fillFn({
        side: 'buy',
        limitPrice: 100,
        bar: { open: 101, high: 102, low: 100, close: 101 },
        atrWick: 1,
        phi0: 0.2,
      }),
    ).toBeCloseTo(0.2, 6)
    expect(
      fillFn({
        side: 'buy',
        limitPrice: 100,
        bar: { open: 101, high: 102, low: 95, close: 101 },
        atrWick: 1,
        phi0: 0.2,
      }),
    ).toBe(1)
  })

  it('settles simultaneous stop+target bar hit strictly as stop-first worst-case loss', async () => {
    const m = await requireRepoModule(LADDER, 'F10-B2')
    expect(
      m.resolveMakerLadderEntry({
        signal: PIN_SIGNAL_BASE,
        row: { date: '2026-03-01T01:00:00.000Z', open: 59_800, high: 62_500, low: 58_500, close: 62_100 },
        index: 11,
        feeRate: 0.001,
      }),
    ).toBeNull()
    const trade = {
      leg: 'intraday-pin-sniper',
      side: 'buy',
      entryIndex: 10,
      entryPrice: 60_000,
      stopPrice: 58_800,
      targetPrice: 62_000,
      horizonSessions: 12,
      feeDrag: 0.0005,
    }
    const exit = m.checkSpotExit(
      trade,
      { date: '2026-03-01T02:00:00.000Z', open: 60_000, high: 62_800, low: 58_500, close: 62_400 },
      { costLow: 59_500 },
      11,
    )
    expect(exit.exitPrice).toBeLessThanOrEqual(58_800)
  })

  it('handles single-rung, empty rungs & toxic funding extremes cleanly in optimizeConditionalLadderWeights', async () => {
    const optimize = await requireApi(COND_LADDER, 'optimizeConditionalLadderWeights', 'F8-B2')
    const single = optimize({
      side: 'buy',
      spotPrice: 100,
      rungs: [99],
      targetPrice: 103,
      stopPrice: 97,
      anchorPrice: 101,
      kappaP: 0.08,
      muA: 0,
      sigmaAnnual: 0.6,
      barsPerYear: 35040,
      fundingRate: 0,
      feeRate: 0.0005,
      slippageRate: 0.0001,
    })
    expect(single.weights.length).toBe(1)
    const empty = optimize({
      side: 'buy',
      spotPrice: 100,
      rungs: [],
      targetPrice: 103,
      stopPrice: 97,
      anchorPrice: 101,
      kappaP: 0.08,
      muA: 0,
      sigmaAnnual: 0.6,
      barsPerYear: 35040,
    })
    expect(empty.allBlocked).toBe(true)
  })

  it('caps maxWeight and handles zero sigmaYzBar / atrWick=0 queue fill boundaries cleanly', async () => {
    const m = await requireRepoModule(LADDER, 'F9-F10-B3')
    expect(
      m.computeConstantRiskWeight({
        riskBudget: 0.5,
        entryPrice: 100,
        stopPrice: 99,
        sigmaYzBar: 0,
        kGap: 2,
        slippageRate: 0.001,
        maxWeight: 0.8,
      }),
    ).toBeCloseTo(0.8, 9)
    expect(
      m.computeQueuePenetrationFill({
        side: 'buy',
        limitPrice: 100,
        bar: { open: 101, high: 101.5, low: 99.9, close: 100.5 },
        atrWick: 0,
        phi0: 0.2,
      }),
    ).toBeGreaterThanOrEqual(0.2)
    expect(
      m.computeQueuePenetrationFill({
        side: 'sell',
        limitPrice: 100,
        bar: { open: 99, high: 100, low: 98.5, close: 99.5 },
        atrWick: 1,
        phi0: 0,
      }),
    ).toBeCloseTo(0, 9)
  })
})

describeMilestone(
  'M2',
  'Tier 2 — F11-F15 Boundaries: Dual-Ledger Isolation, Mirror Symmetry & Causality',
  M2_CONTRACTS,
  () => {
    it('forbids fictional Uniswap AMM pool fees in cex-perp-mm ledger mode', async () => {
      const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F11-B1')
      const cexState = decide({ ...LP_HYBRID_BASE, ...LEDGER_FIXTURES.cexPerpMm })
      expect(cexState.ledgerMode).toBe('cex-perp-mm')
      expect(cexState.poolFeeCarry ?? 0).toBe(0)
      expect(cexState.uniswapV3Inventory).toBeUndefined()
    })

    it('satisfies price-reciprocal involution P -> P0^2 / P mirror symmetry across strategies', async () => {
      const m = await requireRepoModule(ENGINE, 'F12-B1')
      const { rows } = generateIntradayOhlcv({
        intervalMinutes: 15,
        count: 160,
        basePrice: 1000,
        pattern: 'pin-sniper',
      })
      const p0 = rows[0].close
      const mirrorRows = rows.map((r) => {
        const mClose = (p0 * p0) / r.close
        const mOpen = (p0 * p0) / r.open
        const mHigh = (p0 * p0) / r.low
        const mLow = (p0 * p0) / r.high
        return { ...r, open: mOpen, high: mHigh, low: mLow, close: mClose }
      })
      const longRes = m.evaluateChartStrategy({
        strategyId: 'intraday-pin-sniper',
        rows,
        tradingDaysPerYear: 35040,
        fundingRate: -0.0002,
      })
      const shortRes = m.evaluateChartStrategy({
        strategyId: 'intraday-pin-sniper',
        rows: mirrorRows,
        tradingDaysPerYear: 35040,
        fundingRate: 0.0002,
      })
      expect(longRes.trades.length + (longRes.activePosition ? 1 : 0)).toBeGreaterThan(0)
      expect(shortRes.trades.length + (shortRes.activePosition ? 1 : 0)).toBeGreaterThan(0)
      const longHasBuy = [...longRes.trades, ...(longRes.activePosition ? [longRes.activePosition] : [])].some(
        (t) => t.side === 'buy',
      )
      const shortHasSell = [...shortRes.trades, ...(shortRes.activePosition ? [shortRes.activePosition] : [])].some(
        (t) => t.side === 'sell',
      )
      expect(longHasBuy && shortHasSell).toBe(true)
    })

    it('handles zero crash frames cleanly in solveTailAwareWoodburyPrecision without NaN', async () => {
      const solveTail = await requireApi(TAIL_WOODBURY, 'solveTailAwareWoodburyPrecision', 'F13-B1')
      const base = generateCrashCorrelatedUniverse({ count: 60, crashBars: [] })
      const out = solveTail({ ...base, marketReturns: base.marketReturns.map(() => 0.001), tailThresholdSigma: 1.0 })
      expect(out.crashFrameCount).toBe(0)
      expect(out.operator.materializePrecision().flat().every(Number.isFinite)).toBe(true)
    })

    it('handles zero-move vs jump-move onchain-v3-hedged and funding sign flips in cex-perp-mm', async () => {
      const decide = await requireApi(HYBRID, 'evaluateIntradayLpState', 'F11-B2')
      const flatOnchain = decide({
        ...LP_HYBRID_BASE,
        ...LEDGER_FIXTURES.onchainV3Hedged,
        curvatureBleedPerBar: null,
        nextPrice: LEDGER_FIXTURES.onchainV3Hedged.markPrice,
      })
      const jumpOnchain = decide({
        ...LP_HYBRID_BASE,
        ...LEDGER_FIXTURES.onchainV3Hedged,
        curvatureBleedPerBar: null,
        nextPrice: LEDGER_FIXTURES.onchainV3Hedged.markPrice * 0.88,
      })
      expect(jumpOnchain.netCarryPerBar).toBeLessThan(flatOnchain.netCarryPerBar)
      const posFund = decide({
        ...LP_HYBRID_BASE,
        ...LEDGER_FIXTURES.cexPerpMm,
        fundingCarryPerBar: null,
        fundingRate: 0.002,
      })
      const negFund = decide({
        ...LP_HYBRID_BASE,
        ...LEDGER_FIXTURES.cexPerpMm,
        fundingCarryPerBar: null,
        fundingRate: -0.002,
      })
      expect(posFund.ledger.fundingCashflow).not.toBe(negFund.ledger.fundingCashflow)
      expect(posFund.netCarryPerBar).not.toBe(negFund.netCarryPerBar)
    })

    it('handles all-crash frames and single-asset edge cases in solveTailAwareWoodburyPrecision', async () => {
      const solveTail = await requireApi(TAIL_WOODBURY, 'solveTailAwareWoodburyPrecision', 'F13-B2')
      const single = solveTail({
        symbolList: ['BTCUSDT'],
        marketReturns: Array.from({ length: 30 }, () => -0.05),
        returnsMatrix: [Array.from({ length: 30 }, () => -0.05)],
        sigmaYzMarket: 0.01,
      })
      const mat = single.operator.materializePrecision()
      expect(mat.length).toBe(1)
      expect(Number.isFinite(mat[0][0])).toBe(true)
    })

    it('enforces strict causal prefix invariance across strategies and portfolio rotation', async () => {
      const engine = await requireRepoModule(ENGINE, 'F12-B2')
      const rot = await requireRepoModule(ROT_ENGINE, 'F13-B2')
      const { rows } = generateIntradayOhlcv({ intervalMinutes: 15, count: 160, pattern: 'pin-sniper' })
      const prefix = engine.evaluateChartStrategy({
        strategyId: 'intraday-pin-sniper',
        rows: rows.slice(0, 100),
        tradingDaysPerYear: 35040,
      })
      const mut = rows.map((r, i) => (i >= 100 ? { ...r, close: r.close * 1.6, high: r.high * 1.65 } : r))
      assertCausalPrefixEqual(
        prefix.strategyPath,
        engine.evaluateChartStrategy({ strategyId: 'intraday-pin-sniper', rows: mut, tradingDaysPerYear: 35040 })
          .strategyPath,
        100,
        'v2-pin-sniper-prefix',
      )

      const u = generateCryptoUniverse({ intervalMinutes: 60, count: 120 })
      const rPref = rot.evaluatePortfolioRotation({
        universe: u.map((x) => ({ ...x, rows: x.rows.slice(0, 80) })),
        maxSlots: 3,
        feeRate: 0.001,
      })
      const rFull = rot.evaluatePortfolioRotation({
        universe: u.map((x) => ({ ...x, rows: x.rows.map((r, i) => (i >= 80 ? { ...r, close: r.close * 1.5 } : r)) })),
        maxSlots: 3,
        feeRate: 0.001,
      })
      assertCausalPrefixEqual(rPref.equityCurve, rFull.equityCurve, rPref.equityCurve.length, 'v2-rotation-prefix')
    })

    it('guards store cursor clamping, invalid interval rejection, and corrupt localStorage recovery', async () => {
      window.localStorage.setItem('lab.chartOverlays.v13', '{broken-json')
      const ov = await requireRepoModule('src/composables/useChartOverlays.js', 'F14-B1')
      expect(ov.useChartOverlays().priceBands).toBe(true)
      createIsolatedPinia()
      const store = (await requireRepoModule('src/stores/labStore.js', 'F14-B2')).useLabStore()
      await importRowsToStore(store, generateIntradayOhlcv({ intervalMinutes: 15, count: 30 }).rows)
      expect(await requireExport(store, 'setIntradayInterval', 'F14-B2')('999x')).toBeNull()
      store.setCursorIndex(-10)
      expect(store.cursor).toBe(0)
      store.setCursorIndex(9999)
      expect(store.cursor).toBe(29)
    })
  },
)
