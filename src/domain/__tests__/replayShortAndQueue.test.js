import { describe, expect, it } from 'vitest'
import { buildDailyReplay } from '../replay/dailyReplay.js'
import {
  accountExit,
  applyFill,
  orderExitPlan,
  resolveLongLotExit,
  resolveNextSessionLimitFill,
} from '../replay/dailyReplayExecution.js'
import { closeShortAccountPosition, resolveShortLotExit } from '../replay/dailyReplayShortExecution.js'
import { buildDecisionGraph } from '../strategy-planning/orderPlan.js'
import { openPortfolioSlot, settlePortfolioSlotExit } from '../strategy-planning/portfolioRotationWoodbury.js'

describe('dailyReplay bidirectional short execution & queue penetration fill (R4.3 / R5.2)', () => {
  it('applies penetration-depth queue fill (phi0 = 0.20 at zero touch -> 1.0 at deep wick)', () => {
    const buyOrder = { side: 'buy', price: 95, notional: 1000 }
    const untouched = resolveNextSessionLimitFill({
      row: { date: '2026-01-02', open: 97, high: 98, low: 95.01, close: 96 },
      index: 2,
      signalIndex: 1,
      order: buyOrder,
      atrWick: 2,
    })
    expect(untouched).toBeNull()

    const zeroPenBuy = resolveNextSessionLimitFill({
      row: { date: '2026-01-02', open: 97, high: 98, low: 95, close: 96 },
      index: 2,
      signalIndex: 1,
      order: buyOrder,
      atrWick: 2,
    })
    expect(zeroPenBuy.fillFraction).toBeCloseTo(0.2, 12)

    const deepBuy = resolveNextSessionLimitFill({
      row: { date: '2026-01-02', open: 97, high: 98, low: 93, close: 96 },
      index: 2,
      signalIndex: 1,
      order: buyOrder,
      atrWick: 2,
    })
    expect(deepBuy.fillFraction).toBe(1)

    const sellOrder = { side: 'sell', price: 105, notional: 1000 }
    const zeroPenSell = resolveNextSessionLimitFill({
      row: { date: '2026-01-02', open: 103, high: 105, low: 102, close: 104 },
      index: 2,
      signalIndex: 1,
      order: sellOrder,
      atrWick: 2,
    })
    expect(zeroPenSell.fillFraction).toBeCloseTo(0.2, 12)

    const applied = applyFill({
      pendingOrder: {
        order: {
          ...buyOrder,
          targetPrice: 105,
          stopPrice: 90,
          formulaHorizonSessions: 10,
          horizonBinding: { eligible: true, mode: 'explicit-scenario' },
        },
        signalDate: '2026-01-01',
        signalIndex: 1,
      },
      fill: zeroPenBuy,
      cash: 10000,
      exitPlans: [],
      fee: 0.001,
      nextPlan: orderExitPlan({
        order: { side: 'buy', targetPrice: 105, stopPrice: 90, formulaHorizonSessions: 10 },
        formulaStrategy: null,
        fill: zeroPenBuy,
        input: { exitTargetReturn: 0 },
      }),
    })
    expect(applied.event.notional).toBeCloseTo(200, 12)
  })

  it('opens and exits short margin lots with conservative stop-first ordering and tracks cash equity accurately', () => {
    const shortOrder = {
      side: 'sell',
      price: 105,
      targetPrice: 95,
      stopPrice: 110,
      notional: 2000,
      formulaHorizonSessions: 10,
      horizonBinding: { eligible: true, mode: 'explicit-scenario' },
    }
    const fill = { index: 5, date: '2026-01-06', price: 105, fillFraction: 1, priceSource: 'limit-touch' }
    const nextPlan = orderExitPlan({ order: shortOrder, formulaStrategy: null, fill, input: { exitTargetReturn: 0 } })
    expect(nextPlan.side).toBe('sell')
    expect(nextPlan.targetPrice).toBe(95)

    const opened = applyFill({
      pendingOrder: { order: shortOrder, signalDate: '2026-01-05', signalIndex: 4 },
      fill,
      cash: 10000,
      exitPlans: [],
      fee: 0.001,
      nextPlan,
    })
    expect(opened.cash).toBe(8000)
    expect(opened.event.positionSide).toBe('short')
    expect(opened.exitPlans).toHaveLength(1)

    // Both high >= stop (110) and low <= target (95) on same bar -> stop-first!
    const stopped = accountExit({
      row: { date: '2026-01-07', open: 106, high: 111, low: 92, close: 94 },
      index: 6,
      market: { atrPercent: 0.02, costHigh: 120, momentumFast: 0 },
      cash: opened.cash,
      fee: 0.001,
      profile: { cutMomentumAtr: 1, cutMomentumMin: 0.01 },
      exitPlans: opened.exitPlans,
      input: { exitTargetReturn: 0 },
    })
    expect(stopped.events[0].reason).toBe('失效')
    expect(stopped.events[0].fillPrice).toBe(110)
    expect(stopped.events[0].positionSide).toBe('short')
    expect(stopped.events[0].pnl).toBeLessThan(0)
  })

  it('supports marginMode spot guard while allowing bidirectional shorting by default in buildDailyReplay', () => {
    const rows = Array.from({ length: 120 }, (_, i) => {
      const close = 100 + Math.sin(i / 6) * 12
      return {
        date: `2024-${String(Math.floor(i / 30) + 1).padStart(2, '0')}-${String((i % 30) + 1).padStart(2, '0')}`,
        timestamp: i,
        open: close,
        high: close + 1.5,
        low: close - 1.5,
        close,
        volume: 1000,
      }
    })
    const spotOnly = buildDailyReplay(rows, {
      capital: 10000,
      replayFeeRate: 0.001,
      iv: 0.4,
      tradingDaysPerYear: 252,
      marginMode: 'spot',
    })
    expect(spotOnly.trades.some((t) => t.positionSide === 'short')).toBe(false)
  })

  it('enforces worst-case stop-first when open gaps through target and intrabar hits stop (Defect 2)', () => {
    const longExit = resolveLongLotExit({
      row: { date: '2026-01-10', open: 115, high: 116, low: 90, close: 112 },
      index: 5,
      market: { atrPercent: 0.02, costLow: 80, momentumFast: 0 },
      profile: {},
      plan: { side: 'buy', baseAmount: 1, investedCost: 100, targetPrice: 110, stopPrice: 95 },
      input: {},
    })
    expect(longExit.reason).toBe('失效')
    expect(longExit.price).toBe(95)
    expect(longExit.exitPriceSource).toBe('stop-touch')

    const shortExit = resolveShortLotExit({
      row: { date: '2026-01-10', open: 85, high: 108, low: 84, close: 88 },
      index: 5,
      market: { atrPercent: 0.02, costHigh: 120, momentumFast: 0 },
      profile: {},
      plan: { side: 'sell', baseAmount: 1, investedCost: 100, entryPrice: 100, targetPrice: 90, stopPrice: 105 },
      input: {},
    })
    expect(shortExit.reason).toBe('失效')
    expect(shortExit.price).toBe(105)
    expect(shortExit.exitPriceSource).toBe('stop-touch')
  })

  it('covers open short lots first on buy fills and maintains symmetric 2-leg roundtrip fee drag (Defect 4 & Minor 1)', () => {
    const shortOrder = {
      side: 'sell',
      price: 100,
      targetPrice: 90,
      stopPrice: 110,
      notional: 2000,
      formulaHorizonSessions: 10,
      horizonBinding: { eligible: true, mode: 'explicit-scenario' },
    }
    const openFill = { index: 2, date: '2026-01-03', price: 100, fillFraction: 1, priceSource: 'limit-touch' }
    const shortPlan = orderExitPlan({
      order: shortOrder,
      formulaStrategy: null,
      fill: openFill,
      input: { exitTargetReturn: 0 },
    })
    const openedShort = applyFill({
      pendingOrder: { order: shortOrder, signalDate: '2026-01-02', signalIndex: 1 },
      fill: openFill,
      cash: 10000,
      exitPlans: [],
      fee: 0.001,
      nextPlan: shortPlan,
    })
    expect(openedShort.shortBase).toBeCloseTo((2000 * 0.999) / 100, 12)

    // Flat exit (entry === exit === 100): short margin pays exact symmetric 2-leg fee drag as long spot
    const flatClose = closeShortAccountPosition({
      row: { date: '2026-01-04' },
      index: 3,
      cash: openedShort.cash,
      fee: 0.001,
      plan: openedShort.exitPlans[0],
      exit: {
        price: 100,
        reason: '到期',
        intrabarBothHit: false,
        intrabarPolicy: 'p',
        exitPriceSource: 'close-expiry',
      },
    })
    expect(flatClose.event.pnl).toBeCloseTo(2000 * ((1 - 0.001) ** 2 - 1), 10)

    // Partial buy cover reduces open short lot rather than opening a simultaneous opposing long lot
    const buyCoverFill = { index: 3, date: '2026-01-04', price: 100, fillFraction: 1, priceSource: 'limit-touch' }
    const buyOrder = {
      side: 'buy',
      price: 100,
      targetPrice: 110,
      stopPrice: 90,
      notional: 1000,
      formulaHorizonSessions: 10,
    }
    const partialCover = applyFill({
      pendingOrder: { order: buyOrder, signalDate: '2026-01-03', signalIndex: 2 },
      fill: buyCoverFill,
      cash: openedShort.cash,
      exitPlans: openedShort.exitPlans,
      fee: 0.001,
      nextPlan: orderExitPlan({
        order: buyOrder,
        formulaStrategy: null,
        fill: buyCoverFill,
        input: { exitTargetReturn: 0 },
      }),
    })
    expect(partialCover.base).toBe(0)
    expect(partialCover.shortBase).toBeCloseTo(openedShort.shortBase - 10, 10)
    expect(partialCover.event.positionSide).toBe('short')
    expect(partialCover.event.reason).toBe('平空')

    // Over-cover buy closes all remaining short first, then opens net long with remaining notional
    const overCoverOrder = { ...buyOrder, notional: 2500 }
    const fullCoverAndFlip = applyFill({
      pendingOrder: { order: overCoverOrder, signalDate: '2026-01-03', signalIndex: 2 },
      fill: buyCoverFill,
      cash: openedShort.cash,
      exitPlans: openedShort.exitPlans,
      fee: 0.001,
      nextPlan: orderExitPlan({
        order: overCoverOrder,
        formulaStrategy: null,
        fill: buyCoverFill,
        input: { exitTargetReturn: 0 },
      }),
    })
    expect(fullCoverAndFlip.shortBase).toBe(0)
    expect(fullCoverAndFlip.base).toBeGreaterThan(0)
    expect(fullCoverAndFlip.events).toHaveLength(2)
    expect(fullCoverAndFlip.events[0].reason).toBe('平空')
    expect(fullCoverAndFlip.events[1].reason).toBe('建仓')

    // Portfolio rotation Woodbury short slot also pays symmetric 2-leg fee on flat exit
    const slotLong = openPortfolioSlot({
      signal: {
        side: 'buy',
        leg: 'vol-breakout',
        legLabel: 'b',
        signalClose: 100,
        stopPrice: 95,
        targetPrice: 112,
        horizonSessions: 10,
      },
      row: { date: '2026-01-03', open: 100, high: 101, low: 99, close: 100 },
      barIdx: 2,
      cash: 10000,
      totalEquity: 10000,
      riskBudget: 0.02,
      slotWeightCap: 0.5,
      feeRate: 0.002,
      useMakerLadder: false,
    })
    const slotShort = openPortfolioSlot({
      signal: {
        side: 'sell',
        leg: 'vol-breakout',
        legLabel: 's',
        signalClose: 100,
        stopPrice: 105,
        targetPrice: 88,
        horizonSessions: 10,
      },
      row: { date: '2026-01-03', open: 100, high: 101, low: 99, close: 100 },
      barIdx: 2,
      cash: 10000,
      totalEquity: 10000,
      riskBudget: 0.02,
      slotWeightCap: 0.5,
      feeRate: 0.002,
      useMakerLadder: false,
    })
    const settledLong = settlePortfolioSlotExit(slotLong, { exitPrice: 100 })
    const settledShort = settlePortfolioSlotExit(slotShort, { exitPrice: 100 })
    expect(settledShort.netPnl).toBeCloseTo(settledLong.netPnl, 10)
    expect(settledShort.exitProceeds).toBeCloseTo(settledLong.exitProceeds, 10)
  })

  it('flips oversized sell from long to residual short and covers short even when cash === 0', () => {
    const buyOrder = {
      side: 'buy',
      price: 100,
      targetPrice: 110,
      stopPrice: 90,
      notional: 100,
      formulaHorizonSessions: 10,
      horizonBinding: { eligible: true, mode: 'explicit-scenario' },
    }
    const longFill = { index: 1, date: '2026-01-02', price: 100, fillFraction: 1, priceSource: 'limit-touch' }
    const openedLong = applyFill({
      pendingOrder: { order: buyOrder, signalDate: '2026-01-01', signalIndex: 0 },
      fill: longFill,
      cash: 100,
      exitPlans: [],
      fee: 0.001,
      nextPlan: orderExitPlan({
        order: buyOrder,
        formulaStrategy: null,
        fill: longFill,
        input: { exitTargetReturn: 0 },
      }),
    })
    expect(openedLong.base).toBeCloseTo(0.999, 12)
    expect(openedLong.cash).toBe(0)

    // Oversized sell while base > 0: non-spot flips residual into short lot; spot keeps shortBase = 0
    const flipSellOrder = {
      side: 'sell',
      price: 100,
      targetPrice: 90,
      stopPrice: 110,
      notional: 150,
      formulaHorizonSessions: 10,
      horizonBinding: { eligible: true, mode: 'explicit-scenario' },
    }
    const sellFill = { index: 2, date: '2026-01-03', price: 100, fillFraction: 1, priceSource: 'limit-touch' }
    const flipped = applyFill({
      pendingOrder: { order: flipSellOrder, signalDate: '2026-01-02', signalIndex: 1 },
      fill: sellFill,
      cash: openedLong.cash,
      exitPlans: openedLong.exitPlans,
      fee: 0.001,
      nextPlan: orderExitPlan({
        order: flipSellOrder,
        formulaStrategy: null,
        fill: sellFill,
        input: { exitTargetReturn: 0 },
      }),
    })
    expect(flipped.base).toBe(0)
    expect(flipped.shortBase).toBeGreaterThan(0)
    expect(flipped.events.map((e) => e.reason)).toEqual(['减仓', '开空'])

    const spotBlocked = applyFill({
      pendingOrder: { order: flipSellOrder, signalDate: '2026-01-02', signalIndex: 1 },
      fill: sellFill,
      cash: openedLong.cash,
      exitPlans: openedLong.exitPlans,
      fee: 0.001,
      nextPlan: null,
    })
    expect(spotBlocked.base).toBe(0)
    expect(spotBlocked.shortBase).toBe(0)
    expect(spotBlocked.events.map((e) => e.reason)).toEqual(['减仓'])

    // Zero-cash short cover: buildDecisionGraph produces buy orders when cash === 0 && shortBase > 0
    const coverGraph = buildDecisionGraph({
      market: {
        rows: 120,
        markPrice: 90,
        costAnchor: 100,
        costRecent: 100,
        costLow: 95,
        costHigh: 105,
        costDistance: -0.1,
        annualVol: 0.4,
        atrPercent: 0.02,
        momentumFast: 0.03,
        momentumSlow: 0.01,
        costSlopeRecent: 0,
      },
      input: {
        entryPrice: 90,
        formulaHorizonSessions: 13,
        formulaHorizonState: {
          context: {
            mode: 'formula-derived',
            side: 'long',
            cycleStartPrice: 90,
            anchorPrice: 100,
            targetPrice: 95,
            targetSource: 'adaptive-cost-lower',
            halfLifeSessions: 13,
            availableAt: 'test:close',
            executionAuthority: 'none',
          },
        },
        iv: 0.4,
        deltaSlope: 0.3,
        exitTargetReturn: 0,
        capital: 0,
        strategyProfile: 'balanced',
        tradingDaysPerYear: 252,
        dynamicHoldingGate: {
          status: '观察',
          candidateStatus: '观察',
          phase: 'repair-start',
          blockedReasons: [],
          executionAuthority: 'none',
        },
      },
      account: { cash: 0, base: 0, shortBase: 100, costBasis: 10000, equity: 11000 },
    })
    expect(coverGraph.plan.primaryOrders.length).toBeGreaterThan(0)
    expect(coverGraph.plan.primaryOrders[0].side).toBe('buy')
    expect(coverGraph.plan.primaryOrders[0].notional).toBeGreaterThan(0)
  })
})
