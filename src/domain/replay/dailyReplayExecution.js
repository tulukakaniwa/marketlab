import { deriveRecoveryHorizon } from '../formulas/core.js'
import { computeQueuePenetrationFill } from '../strategy-planning/makerLadderRules.js'
import {
  exitTargetReturn,
  initialExitPlan,
  mergeExitPlan,
  orderExitPlan,
  positionTotals,
  reducePlansProRata,
  totalExitPlansEquity,
} from './dailyReplayLots.js'
import { formulaStrategySnapshot } from './dailyReplayReport.js'
import {
  applyShortMarginFill,
  closeShortAccountPosition,
  coverShortMarginFill,
  eventRow,
  resolveShortLotExit,
} from './dailyReplayShortExecution.js'

export { initialExitPlan, mergeExitPlan, orderExitPlan, positionTotals, totalExitPlansEquity }

const INTRABAR_POLICY = 'open-gap-first-then-stop-first-when-intrabar-order-unknown'

export function accountExit({ row, index, market, cash, fee, profile, exitPlans, input }) {
  if (!Array.isArray(exitPlans) || exitPlans.length === 0) return null
  let nextCash = cash
  const remainingPlans = []
  const events = []
  let hadLongExit = false
  let hadShortExit = false

  for (const plan of exitPlans) {
    const isShort = plan.side === 'sell'
    const exit = isShort
      ? resolveShortLotExit({ row, index, market, profile, plan, input })
      : resolveLongLotExit({ row, index, market, profile, plan, input })
    if (!exit) {
      remainingPlans.push(plan)
      continue
    }
    const closed = isShort
      ? closeShortAccountPosition({ row, index, cash: nextCash, fee, plan, exit })
      : closeAccountPosition({ row, index, cash: nextCash, fee, plan, exit })
    nextCash = closed.cash
    events.push(closed.event)
    if (isShort) hadShortExit = true
    else hadLongExit = true
  }

  if (events.length === 0) return null
  const totals = positionTotals(remainingPlans)
  return {
    cash: nextCash,
    base: totals.base,
    shortBase: totals.shortBase,
    costBasis: totals.costBasis,
    exitPlans: remainingPlans,
    events,
    hadLongExit,
    hadShortExit,
  }
}

export function resolveLongLotExit({ row, index, market, profile, plan, input }) {
  if (!plan || plan.baseAmount <= 0) return null
  if (Number.isFinite(plan.eligibleExitIndex) && index < plan.eligibleExitIndex) return null
  const averageCost = plan.investedCost / plan.baseAmount
  const target = finite(plan.targetPrice) ? Number(plan.targetPrice) : averageCost * (1 + exitTargetReturn(input))
  const stop = finite(plan.stopPrice) ? Number(plan.stopPrice) : null
  const targetHit = finite(row?.high) && row.high >= target
  const stopHit = stop !== null && finite(row?.low) && row.low <= stop
  const gapThroughTarget = targetHit && finite(row?.open) && row.open >= target
  const gapThroughStop = stopHit && finite(row?.open) && row.open <= stop

  // Strict worst-case ordering: open gap-through-stop BEFORE intrabar stop-touch,
  // and both stop conditions BEFORE open gap-through-target / target-touch.
  if (gapThroughStop) {
    return {
      price: Number(row.open),
      reason: '失效',
      intrabarBothHit: targetHit,
      intrabarPolicy: INTRABAR_POLICY,
      exitPriceSource: 'open-gap-through-stop',
    }
  }
  if (stopHit) {
    return {
      price: stop,
      reason: '失效',
      intrabarBothHit: targetHit,
      intrabarPolicy: INTRABAR_POLICY,
      exitPriceSource: 'stop-touch',
    }
  }
  if (gapThroughTarget) {
    return {
      price: Number(row.open),
      reason: '目标',
      intrabarBothHit: false,
      intrabarPolicy: INTRABAR_POLICY,
      exitPriceSource: 'open-gap-through-target',
    }
  }
  if (targetHit) {
    return {
      price: target,
      reason: '目标',
      intrabarBothHit: false,
      intrabarPolicy: INTRABAR_POLICY,
      exitPriceSource: 'target-touch',
    }
  }

  const cutMomentum = Math.max(
    (Number(market?.atrPercent) || 0) * (Number(profile?.cutMomentumAtr) || 0),
    Number(profile?.cutMomentumMin) || 0,
  )
  if (row.close < market.costLow && market.momentumFast < -cutMomentum) {
    return {
      price: row.close,
      reason: '风控',
      intrabarBothHit: false,
      intrabarPolicy: INTRABAR_POLICY,
      exitPriceSource: 'close-risk-rule',
    }
  }
  if (Number.isFinite(plan.expiresAt) && index >= plan.expiresAt) {
    return {
      price: row.close,
      reason: '到期',
      intrabarBothHit: false,
      intrabarPolicy: INTRABAR_POLICY,
      exitPriceSource: 'close-expiry',
    }
  }
  return null
}

export function closeAccountPosition({ row, index, cash, fee, plan, exit }) {
  const sellBase = plan.baseAmount
  const proceeds = sellBase * exit.price * (1 - fee)
  const netPnl = proceeds - plan.investedCost
  return {
    cash: cash + proceeds,
    event: {
      side: 'sell',
      positionSide: 'long',
      lotId: plan.lotId,
      signalDate: null,
      fillDate: row.date,
      exitDate: row.date,
      exitIndex: index,
      fillPrice: exit.price,
      exitPrice: exit.price,
      targetPrice: plan.targetPrice,
      stopPrice: plan.stopPrice,
      formulaHorizonSessions: plan.formulaHorizonSessions ?? null,
      recoveryFraction: plan.horizonBinding?.recoveryFraction ?? null,
      horizonBinding: plan.horizonBinding ?? null,
      expiresAt: plan.expiresAt ?? null,
      eligibleExitIndex: plan.eligibleExitIndex ?? null,
      sameBarExitPolicy: plan.sameBarExitPolicy ?? null,
      notional: sellBase * exit.price,
      baseAmount: sellBase,
      investedCost: plan.investedCost,
      pnl: netPnl,
      returnRate: plan.investedCost > 0 ? netPnl / plan.investedCost : 0,
      reason: exit.reason,
      intrabarBothHit: exit.intrabarBothHit,
      intrabarPolicy: exit.intrabarPolicy,
      exitPriceSource: exit.exitPriceSource,
      formulaStrategy: formulaStrategySnapshot(plan.formulaStrategy),
    },
  }
}

export function resolveNextSessionLimitFill({ row, index, order, signalIndex, atrWick = null, phi0 = 0.2 }) {
  if (!row || !order || index <= signalIndex) return null
  const fillFraction = computeQueuePenetrationFill({
    side: order.side,
    limitPrice: order.price,
    bar: row,
    atrWick,
    phi0,
  })
  if (!(fillFraction > 0)) return null
  if (order.side === 'buy') {
    const price = row.open <= order.price ? row.open : order.price
    return {
      index,
      date: row.date,
      price,
      fillFraction,
      priceSource: row.open <= order.price ? 'next-open' : 'limit-touch',
    }
  }
  if (order.side === 'sell') {
    const price = row.open >= order.price ? row.open : order.price
    return {
      index,
      date: row.date,
      price,
      fillFraction,
      priceSource: row.open >= order.price ? 'next-open' : 'limit-touch',
    }
  }
  return null
}

export function rebindFormulaHorizonAtFill(order, fill) {
  const binding = order?.horizonBinding
  if (!binding?.eligible || !Number.isFinite(fill?.price) || fill.price <= 0) return null
  if (binding.mode === 'explicit-scenario') {
    return {
      ...order,
      horizonBinding: {
        ...binding,
        cycleStartPrice: fill.price,
        availableAt: `${fill.date}:fill`,
        fillPriceSource: fill.priceSource,
      },
    }
  }
  const expectedSide = order.side === 'buy' ? 'long' : order.side === 'sell' ? 'short' : null
  if (binding.side !== expectedSide || !expectedSide) return null
  const recovery = deriveRecoveryHorizon({
    cycleStartPrice: fill.price,
    anchorPrice: binding.anchorPrice,
    targetPrice: order.targetPrice,
    halfLifeSessions: binding.halfLifeSessions,
    side: binding.side,
    availableAt: `${fill.date}:fill`,
  })
  if (!recovery.eligible) return null
  return {
    ...order,
    formulaHorizonSessions: recovery.modelHorizonSessions,
    horizonBinding: {
      ...binding,
      ...recovery,
      mode: 'formula-derived',
      targetSource: binding.targetSource,
      fillPriceSource: fill.priceSource,
      rederivedAtFill: true,
    },
  }
}

function openLongSpotFill({ pendingOrder, fill, cash, exitPlans, fee, nextPlan, scaledNotional }) {
  const spend = Math.min(scaledNotional, cash)
  if (spend <= 0 || !nextPlan) return null
  const { order, signalDate } = pendingOrder
  const acquired = (spend * (1 - fee)) / fill.price
  const plannedOrder = {
    ...order,
    targetPrice: nextPlan.targetPrice,
    stopPrice: nextPlan.stopPrice,
    formulaHorizonSessions: nextPlan.formulaHorizonSessions,
    horizonBinding: nextPlan.horizonBinding,
  }
  const nextExitPlans = mergeExitPlan({
    currentPlans: exitPlans,
    addedBase: acquired,
    addedCost: spend,
    nextPlan: { ...nextPlan, side: 'buy' },
  })
  const nextTotals = positionTotals(nextExitPlans)
  const openEvent = eventRow({
    order: plannedOrder,
    positionSide: 'long',
    exitPlan: nextExitPlans.at(-1),
    formulaStrategy: pendingOrder.formulaStrategy,
    signalDate,
    signalIndex: pendingOrder.signalIndex,
    fill,
    pnl: 0,
    reason: '建仓',
    notional: spend,
    baseAmount: acquired,
    investedCost: spend,
  })
  return {
    cash: cash - spend,
    base: nextTotals.base,
    shortBase: nextTotals.shortBase,
    costBasis: nextTotals.costBasis,
    exitPlans: nextExitPlans,
    event: openEvent,
    events: [openEvent],
  }
}

export function applyFill({ pendingOrder, fill, cash, exitPlans, fee, nextPlan = null }) {
  const { order, signalDate } = pendingOrder
  const totals = positionTotals(exitPlans)
  const fillFrac = Number.isFinite(fill.fillFraction) && fill.fillFraction > 0 ? Math.min(1, fill.fillFraction) : 1
  const scaledNotional = order.notional * fillFrac

  if (order.side === 'buy') {
    if (totals.shortBase > 0) {
      const covered = coverShortMarginFill({
        pendingOrder,
        fill,
        cash,
        exitPlans,
        fee,
        scaledNotional,
        shortBase: totals.shortBase,
      })
      if (!covered) return null
      const afterTotals = positionTotals(covered.exitPlans)
      if (afterTotals.shortBase <= 1e-12 && covered.remainingNotional > 1e-9 && nextPlan && covered.cash > 0) {
        const openedLong = openLongSpotFill({
          pendingOrder,
          fill,
          cash: covered.cash,
          exitPlans: covered.exitPlans,
          fee,
          nextPlan,
          scaledNotional: covered.remainingNotional,
        })
        if (openedLong) return { ...openedLong, event: covered.event, events: [covered.event, openedLong.event] }
      }
      return {
        cash: covered.cash,
        base: afterTotals.base,
        shortBase: afterTotals.shortBase,
        costBasis: afterTotals.costBasis,
        exitPlans: covered.exitPlans,
        event: covered.event,
        events: [covered.event],
      }
    }
    return openLongSpotFill({ pendingOrder, fill, cash, exitPlans, fee, nextPlan, scaledNotional })
  }

  if (totals.longBase > 0) {
    const sellBase = Math.min(totals.longBase, scaledNotional / fill.price)
    if (sellBase <= 0) return null
    const reduction = reducePlansProRata(exitPlans, sellBase)
    const proceeds = sellBase * fill.price * (1 - fee)
    const nextCash = cash + proceeds
    const afterReduceTotals = positionTotals(reduction.exitPlans)
    const reduceEvent = eventRow({
      order,
      positionSide: 'long',
      formulaStrategy: pendingOrder.formulaStrategy,
      signalDate,
      signalIndex: pendingOrder.signalIndex,
      fill,
      pnl: proceeds - reduction.removedCost,
      reason: '减仓',
      notional: sellBase * fill.price,
      baseAmount: sellBase,
      investedCost: reduction.removedCost,
    })
    const remainingNotional = Math.max(0, scaledNotional - sellBase * fill.price)
    if (afterReduceTotals.longBase <= 1e-12 && remainingNotional > 1e-9 && nextPlan && nextCash > 0) {
      const openedShort = applyShortMarginFill({
        pendingOrder,
        fill,
        cash: nextCash,
        exitPlans: reduction.exitPlans,
        fee,
        nextPlan,
        scaledNotional: remainingNotional,
        mergeExitPlan,
        positionTotals,
      })
      if (openedShort) return { ...openedShort, event: reduceEvent, events: [reduceEvent, openedShort.event] }
    }
    return {
      cash: nextCash,
      base: afterReduceTotals.base,
      shortBase: afterReduceTotals.shortBase,
      costBasis: afterReduceTotals.costBasis,
      exitPlans: reduction.exitPlans,
      event: reduceEvent,
      events: [reduceEvent],
    }
  }

  return applyShortMarginFill({
    pendingOrder,
    fill,
    cash,
    exitPlans,
    fee,
    nextPlan,
    scaledNotional,
    mergeExitPlan,
    positionTotals,
  })
}

function finite(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
}
