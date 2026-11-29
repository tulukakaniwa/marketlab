import { resolveExitTargetReturn } from '../formulas/core.js'
import { formulaStrategySnapshot } from './dailyReplayReport.js'
import { markLotEquity } from './dailyReplayShortExecution.js'

const SAME_BAR_EXIT_POLICY = 'defer-to-next-complete-bar-after-fill'

export function initialExitPlan({ initialBaseNotional, initialPrice, startIndex, states, input }) {
  if (initialBaseNotional <= 0 || initialPrice <= 0) return []
  const market = states[startIndex] ?? null
  const scenarioHorizon = explicitScenarioHorizon(input)
  return [
    {
      side: 'buy',
      lotId: `initial-${startIndex}`,
      baseAmount: initialBaseNotional / initialPrice,
      investedCost: initialBaseNotional,
      entryIndex: startIndex,
      entryDate: null,
      entryPrice: initialPrice,
      targetPrice: initialPrice * (1 + exitTargetReturn(input)),
      stopPrice: finite(market?.costLow) ? market.costLow : null,
      expiresAt: scenarioHorizon ? startIndex + scenarioHorizon : null,
      eligibleExitIndex: startIndex,
      sameBarExitPolicy: 'pre-existing-position-at-replay-start',
      formulaHorizonSessions: scenarioHorizon,
      horizonBinding: null,
      horizonMode: scenarioHorizon ? 'explicit-scenario' : 'missing-input',
      formulaStrategy: null,
    },
  ]
}

export function orderExitPlan({ order, formulaStrategy, fill, input }) {
  const isSell = order.side === 'sell'
  const ret = exitTargetReturn(input)
  const targetByReturn = isSell ? fill.price * Math.max(0.01, 1 - ret) : fill.price * (1 + ret)
  const rawOrderTarget = positive(order.targetPrice)
  const targetPrice = isSell
    ? rawOrderTarget
      ? Math.min(rawOrderTarget, targetByReturn)
      : targetByReturn
    : Math.max(rawOrderTarget ?? 0, targetByReturn)
  return {
    side: isSell ? 'sell' : 'buy',
    entryIndex: fill.index,
    entryDate: fill.date,
    entryPrice: fill.price,
    targetPrice,
    stopPrice: positive(order.stopPrice),
    expiresAt: Number.isFinite(order.formulaHorizonSessions) ? fill.index + order.formulaHorizonSessions : null,
    eligibleExitIndex: fill.index + 1,
    sameBarExitPolicy: SAME_BAR_EXIT_POLICY,
    formulaHorizonSessions: order.formulaHorizonSessions,
    horizonBinding: order.horizonBinding ?? null,
    formulaStrategy: formulaStrategySnapshot(formulaStrategy),
  }
}

export function mergeExitPlan({ currentPlans = [], addedBase, addedCost, nextPlan }) {
  const plans = Array.isArray(currentPlans) ? currentPlans : []
  if (!nextPlan || !(addedBase > 0)) return plans
  return [
    ...plans,
    {
      ...nextPlan,
      lotId: nextPlan.lotId ?? `lot-${nextPlan.entryIndex}-${plans.length}`,
      baseAmount: addedBase,
      investedCost: Math.max(Number(addedCost) || 0, 0),
    },
  ]
}

export function positionTotals(exitPlans) {
  return (exitPlans ?? []).reduce(
    (totals, plan) => {
      const amt = Math.max(Number(plan.baseAmount) || 0, 0)
      const cost = Math.max(Number(plan.investedCost) || 0, 0)
      const isShort = plan.side === 'sell'
      return {
        base: totals.base + (isShort ? 0 : amt),
        longBase: totals.longBase + (isShort ? 0 : amt),
        shortBase: totals.shortBase + (isShort ? amt : 0),
        costBasis: totals.costBasis + cost,
      }
    },
    { base: 0, longBase: 0, shortBase: 0, costBasis: 0 },
  )
}

export function totalExitPlansEquity(exitPlans, closePrice) {
  return (exitPlans ?? []).reduce((sum, plan) => sum + markLotEquity(plan, closePrice), 0)
}

export function reducePlansProRata(exitPlans, sellBase) {
  const totals = positionTotals(exitPlans)
  const ratio = totals.longBase > 0 ? Math.min(sellBase / totals.longBase, 1) : 0
  let removedCost = 0
  const nextPlans = []
  for (const plan of exitPlans ?? []) {
    if (plan.side === 'sell') {
      nextPlans.push(plan)
      continue
    }
    const removedBase = plan.baseAmount * ratio
    const removedPlanCost = plan.investedCost * ratio
    const remainingBase = Math.max(0, plan.baseAmount - removedBase)
    const remainingCost = Math.max(0, plan.investedCost - removedPlanCost)
    removedCost += removedPlanCost
    if (remainingBase > 1e-12) nextPlans.push({ ...plan, baseAmount: remainingBase, investedCost: remainingCost })
  }
  return { exitPlans: nextPlans, removedCost }
}

export function exitTargetReturn(input) {
  return resolveExitTargetReturn(input)
}

function explicitScenarioHorizon(input) {
  if (input?.pathUsesScenarioInputs !== true && input?.horizonMode !== 'explicit-scenario') return null
  const sessions = positive(input?.formulaHorizonSessions)
  return sessions ? Math.max(1, Math.ceil(sessions)) : null
}

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

function finite(value) {
  return value !== null && value !== undefined && Number.isFinite(Number(value))
}
