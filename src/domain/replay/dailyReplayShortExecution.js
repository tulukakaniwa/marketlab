import { resolveExitTargetReturn } from '../formulas/core.js'
import { formulaStrategySnapshot } from './dailyReplayReport.js'

const INTRABAR_POLICY = 'open-gap-first-then-stop-first-when-intrabar-order-unknown'

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

function finite(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
}

export function eventRow({
  order,
  positionSide = 'long',
  exitPlan = null,
  formulaStrategy,
  signalDate,
  signalIndex = null,
  fill,
  pnl,
  reason,
  notional,
  baseAmount,
  investedCost,
}) {
  return {
    side: order.side,
    positionSide,
    lotId: exitPlan?.lotId ?? null,
    signalDate,
    signalIndex,
    fillDate: fill.date,
    exitDate: fill.date,
    exitIndex: fill.index,
    fillPrice: fill.price,
    exitPrice: fill.price,
    targetPrice: order.targetPrice,
    stopPrice: order.stopPrice,
    formulaHorizonSessions: order.formulaHorizonSessions,
    recoveryFraction: order.horizonBinding?.recoveryFraction ?? null,
    horizonBinding: order.horizonBinding ?? null,
    fillPriceSource: fill.priceSource ?? null,
    fillFraction: fill.fillFraction ?? 1,
    expiresAt:
      exitPlan?.expiresAt ??
      (Number.isFinite(order.formulaHorizonSessions) ? fill.index + order.formulaHorizonSessions : null),
    eligibleExitIndex: exitPlan?.eligibleExitIndex ?? null,
    sameBarExitPolicy: exitPlan?.sameBarExitPolicy ?? null,
    notional,
    baseAmount,
    investedCost,
    pnl,
    returnRate: investedCost > 0 ? pnl / investedCost : 0,
    reason,
    formulaStrategy: formulaStrategySnapshot(formulaStrategy),
  }
}

export function resolveShortLotExit({ row, index, market, profile, plan, input }) {
  if (!plan || plan.side !== 'sell' || plan.baseAmount <= 0) return null
  if (Number.isFinite(plan.eligibleExitIndex) && index < plan.eligibleExitIndex) return null
  const entry = positive(plan.entryPrice) ?? plan.investedCost / plan.baseAmount
  const target = finite(plan.targetPrice)
    ? Number(plan.targetPrice)
    : entry * Math.max(0.01, 1 - resolveExitTargetReturn(input))
  const stop = finite(plan.stopPrice) ? Number(plan.stopPrice) : null
  const targetHit = finite(row?.low) && row.low <= target
  const stopHit = stop !== null && finite(row?.high) && row.high >= stop
  const gapThroughTarget = targetHit && finite(row?.open) && row.open <= target
  const gapThroughStop = stopHit && finite(row?.open) && row.open >= stop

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
  if (positive(market?.costHigh) && row.close > market.costHigh && market.momentumFast > cutMomentum) {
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

export function closeShortAccountPosition({ row, index, cash, fee, plan, exit }) {
  const coverBase = plan.baseAmount
  const entry = positive(plan.entryPrice) ?? plan.investedCost / coverBase
  const entryFee = Math.max(Number(plan.entryFee) || 0, 0)
  const grossPnl = coverBase * (entry - exit.price)
  const exitFee = coverBase * exit.price * fee
  const netPnl = grossPnl - entryFee - exitFee
  const returnedCash = Math.max(0, plan.investedCost + netPnl)
  return {
    cash: cash + returnedCash,
    event: {
      side: 'buy',
      positionSide: 'short',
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
      notional: coverBase * exit.price,
      baseAmount: coverBase,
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

export function markLotEquity(plan, closePrice) {
  if (!plan || !(plan.baseAmount > 0) || !(closePrice > 0)) return 0
  if (plan.side === 'sell') {
    const entry = positive(plan.entryPrice) ?? plan.investedCost / plan.baseAmount
    const entryFee = Math.max(Number(plan.entryFee) || 0, 0)
    return Math.max(0, plan.investedCost - entryFee + plan.baseAmount * (entry - closePrice))
  }
  return plan.baseAmount * closePrice
}

export function reduceShortPlansProRata(exitPlans, coverBase, fillPrice) {
  let totalShortBase = 0
  for (const plan of exitPlans ?? []) {
    if (plan.side === 'sell') totalShortBase += Math.max(Number(plan.baseAmount) || 0, 0)
  }
  const ratio = totalShortBase > 0 ? Math.min(coverBase / totalShortBase, 1) : 0
  let removedCost = 0
  let removedEntryFee = 0
  let grossPnl = 0
  const nextPlans = []
  for (const plan of exitPlans ?? []) {
    if (plan.side !== 'sell') {
      nextPlans.push(plan)
      continue
    }
    const removedBase = plan.baseAmount * ratio
    const removedPlanCost = plan.investedCost * ratio
    const planEntryFee = Math.max(Number(plan.entryFee) || 0, 0)
    const removedPlanEntryFee = planEntryFee * ratio
    const entry = positive(plan.entryPrice) ?? (plan.baseAmount > 0 ? plan.investedCost / plan.baseAmount : fillPrice)
    grossPnl += removedBase * (entry - fillPrice)
    removedCost += removedPlanCost
    removedEntryFee += removedPlanEntryFee
    const remainingBase = Math.max(0, plan.baseAmount - removedBase)
    const remainingCost = Math.max(0, plan.investedCost - removedPlanCost)
    const remainingEntryFee = Math.max(0, planEntryFee - removedPlanEntryFee)
    if (remainingBase > 1e-12) {
      nextPlans.push({
        ...plan,
        baseAmount: remainingBase,
        investedCost: remainingCost,
        ...(plan.entryFee !== undefined ? { entryFee: remainingEntryFee } : {}),
      })
    }
  }
  return { exitPlans: nextPlans, removedCost, removedEntryFee, grossPnl }
}

export function coverShortMarginFill({ pendingOrder, fill, cash, exitPlans, fee, scaledNotional, shortBase }) {
  const coverBase = Math.min(shortBase, scaledNotional / fill.price)
  if (coverBase <= 0) return null
  const reduction = reduceShortPlansProRata(exitPlans, coverBase, fill.price)
  const exitFee = coverBase * fill.price * fee
  const netPnl = reduction.grossPnl - reduction.removedEntryFee - exitFee
  const returnedCash = Math.max(0, reduction.removedCost + netPnl)
  return {
    cash: cash + returnedCash,
    exitPlans: reduction.exitPlans,
    remainingNotional: Math.max(0, scaledNotional - coverBase * fill.price),
    event: eventRow({
      order: pendingOrder.order,
      positionSide: 'short',
      formulaStrategy: pendingOrder.formulaStrategy,
      signalDate: pendingOrder.signalDate,
      signalIndex: pendingOrder.signalIndex,
      fill,
      pnl: netPnl,
      reason: '平空',
      notional: coverBase * fill.price,
      baseAmount: coverBase,
      investedCost: reduction.removedCost,
    }),
  }
}

export function applyShortMarginFill({
  pendingOrder,
  fill,
  cash,
  exitPlans,
  fee,
  nextPlan,
  scaledNotional,
  mergeExitPlan,
  positionTotals,
}) {
  const margin = Math.min(scaledNotional, cash)
  if (margin <= 0 || !nextPlan) return null
  const { order, signalDate } = pendingOrder
  const entryFee = margin * fee
  const shortBase = (margin * (1 - fee)) / fill.price
  const plannedOrder = {
    ...order,
    targetPrice: nextPlan.targetPrice,
    stopPrice: nextPlan.stopPrice,
    formulaHorizonSessions: nextPlan.formulaHorizonSessions,
    horizonBinding: nextPlan.horizonBinding,
  }
  const nextExitPlans = mergeExitPlan({
    currentPlans: exitPlans,
    addedBase: shortBase,
    addedCost: margin,
    nextPlan: { ...nextPlan, side: 'sell', entryPrice: fill.price, entryFee },
  })
  const nextTotals = positionTotals(nextExitPlans)
  return {
    cash: cash - margin,
    base: nextTotals.base,
    shortBase: nextTotals.shortBase,
    costBasis: nextTotals.costBasis,
    exitPlans: nextExitPlans,
    event: eventRow({
      order: plannedOrder,
      positionSide: 'short',
      exitPlan: nextExitPlans.at(-1),
      formulaStrategy: pendingOrder.formulaStrategy,
      signalDate,
      signalIndex: pendingOrder.signalIndex,
      fill,
      pnl: 0,
      reason: '开空',
      notional: margin,
      baseAmount: shortBase,
      investedCost: margin,
    }),
  }
}
