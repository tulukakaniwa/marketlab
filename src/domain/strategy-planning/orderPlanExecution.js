import { deriveRecoveryHorizon, resolveExitTargetReturn } from '../formulas/core.js'
import { optimizeConditionalLadderWeights } from './conditionalLadderOptimizer.js'
import { computeConstantRiskWeight, interpolateSqrtRungs } from './makerLadderRules.js'
import { bindPositionHorizon } from './orderPlanHorizonBinding.js'
import { ensureExecutableProfile } from './orderPlanProfile.js'
import { fmt, pctFmt } from './orderPlanUtils.js'

export function buildPositionPlan(timing, bands, account, profile, market, executableInputs = {}) {
  const executableProfile = ensureExecutableProfile(profile, market)
  if (!timing?.side) return emptyPosition(timing, account)
  if (!account.isConfigured) {
    return {
      ...emptyPosition(timing, account),
      action: '缺少账户输入',
      missingInputs: ['account.capital'],
      rule: '缺少账户资金输入，模拟挂单不生成名义金额。',
    }
  }
  const shortCoverNotional = Math.max(Number(account.shortBase) || 0, 0) * market.markPrice
  if (timing.side === 'buy' && account.cash <= 0 && shortCoverNotional <= 0) {
    return {
      ...emptyPosition(timing, account),
      action: '缺少账户资金',
      missingInputs: ['account.capital'],
      rule: '缺少可用现金，模拟挂单不生成买入单。',
    }
  }
  const allowMarginShort = executableInputs.marginMode !== 'spot'
  const hasSellCollateral = account.base > 0 || (allowMarginShort && account.cash > 0)
  if (timing.side === 'sell' && !hasSellCollateral) {
    return {
      ...emptyPosition(timing, account),
      missingInputs: ['account.basePosition'],
      action: '缺少底仓',
      rule: '缺少底仓与保证金资金输入，模拟挂单不生成卖出/做空单。',
    }
  }
  const directionalStopGap = timing.side === 'buy' ? market.markPrice - timing.stop : timing.stop - market.markPrice
  if (!Number.isFinite(directionalStopGap) || directionalStopGap <= 0) {
    return {
      ...emptyPosition(timing, account),
      action: '失效线方向异常',
      missingInputs: ['directional-stop-price'],
      rule: '失效线未位于入场方向的风险侧，模拟挂单保持关闭。',
    }
  }
  const stopDistance = directionalStopGap / market.markPrice
  const signalStrength = timing.signalStrength ?? 0
  const sizingCapital = Math.max(account.equity ?? account.capital ?? 0, 0)
  const riskBudgetPct =
    executableProfile.riskMin + (executableProfile.riskMax - executableProfile.riskMin) * signalStrength
  const riskBudget = sizingCapital * riskBudgetPct
  const exposureCap =
    sizingCapital *
    (executableProfile.exposureMin + (executableProfile.exposureMax - executableProfile.exposureMin) * signalStrength)
  const sigmaYzBar = Number.isFinite(executableInputs.sigmaYzBar)
    ? executableInputs.sigmaYzBar
    : Number.isFinite(market.yangZhangSigmaBar)
      ? market.yangZhangSigmaBar
      : 0
  const slippageRate = Number.isFinite(executableInputs.slippageRate) ? executableInputs.slippageRate : 0
  const constantRiskWeight = computeConstantRiskWeight({
    riskBudget: riskBudgetPct,
    entryPrice: market.markPrice,
    stopPrice: timing.stop,
    sigmaYzBar,
    slippageRate,
  })
  const buyCollateralCap = account.cash > 0 ? account.cash + shortCoverNotional : shortCoverNotional
  const buyCap = Math.min(buyCollateralCap, exposureCap, sizingCapital * constantRiskWeight)
  const spotSellNotional = account.base * market.markPrice
  const sellCap =
    spotSellNotional > 0
      ? Math.min(spotSellNotional, exposureCap, sizingCapital * constantRiskWeight)
      : allowMarginShort
        ? Math.min(account.cash, exposureCap, sizingCapital * constantRiskWeight)
        : 0
  const maxNotional = timing.side === 'buy' ? buyCap : sellCap
  const rawAddTo = timing.side === 'buy' ? (bands?.long.low ?? timing.stop) : (bands?.short.high ?? timing.stop)
  const addToPrice =
    timing.side === 'buy'
      ? Math.max(timing.stop + 0.1 * (market.markPrice - timing.stop), Math.min(rawAddTo, market.markPrice))
      : Math.min(timing.stop - 0.1 * (timing.stop - market.markPrice), Math.max(rawAddTo, market.markPrice))

  const exitTargetReturn = resolveExitTargetReturn(executableInputs)
  const targetByReturn =
    timing.side === 'buy'
      ? market.markPrice * (1 + exitTargetReturn)
      : market.markPrice * Math.max(0.01, 1 - exitTargetReturn)
  const plannedTarget =
    timing.side === 'buy' ? Math.max(timing.target, targetByReturn) : Math.min(timing.target, targetByReturn)
  const horizonBinding = bindPositionHorizon({
    side: timing.side,
    targetPrice: plannedTarget,
    market,
    inputs: executableInputs,
  })
  if (!horizonBinding?.eligible) {
    return {
      ...emptyPosition(timing, account),
      action: '周期与目标不匹配',
      missingInputs: [horizonBinding?.reason ?? 'side-target-horizon-binding'],
      rule: '目标价、方向、冻结成本锚与周期未形成同一公式绑定，模拟挂单保持关闭。',
    }
  }
  const buyCashSpend = timing.side === 'buy' ? Math.max(0, maxNotional - shortCoverNotional) : 0
  const sellCashMargin = timing.side === 'sell' && spotSellNotional <= 0 ? maxNotional : 0
  const reserveCash = Math.max(0, account.cash - buyCashSpend - sellCashMargin)
  return {
    action: timing.action,
    side: timing.side,
    maxNotional,
    firstNotional: maxNotional * executableProfile.firstWeight,
    reserveCash,
    riskBudget,
    riskBudgetPct,
    constantRiskWeight,
    stopDistance,
    stopPrice: timing.stop,
    targetPrice: plannedTarget,
    referenceTargetPrice: timing.target,
    exitTargetReturn,
    addToPrice,
    formulaHorizonSessions: horizonBinding.modelHorizonSessions,
    horizonBinding,
    iv: executableInputs.iv ?? market.annualVol ?? 0.4,
    barsPerYear: executableInputs.barsPerYear ?? executableInputs.tradingDaysPerYear ?? 365,
    fundingRate: executableInputs.fundingRate ?? 0,
    feeRate: executableInputs.feeRate ?? 0.001,
    slippageRate,
    executionStatus: 'simulation-only',
    sizingBasis: 'profile-scaled-by-normal-reference-extremeness',
    rule:
      timing.side === 'buy'
        ? `账户资金已配置；模拟挂单使用 ${pctFmt(executableProfile.firstWeight)} 首笔权重和失效线 ${fmt(timing.stop)}。`
        : `卖方/空头结构就绪；模拟挂单使用结构目标 ${fmt(plannedTarget)} 与失效线 ${fmt(timing.stop)}。`,
    missingInputs: [],
  }
}

export function buildExecutionPlan(position, bands, account, market) {
  if (!position?.side || position.maxNotional <= 0 || !bands) return emptyPlan()
  const geometricRungs = interpolateSqrtRungs({
    startPrice: market.markPrice,
    endPrice: position.addToPrice,
  })
  const uniqueGeometric = deduplicateRungs(geometricRungs, position.side === 'buy' ? 'desc' : 'asc')
  if (!uniqueGeometric.length) return emptyPlan()

  const halfLife = position.horizonBinding?.halfLifeSessions ?? position.formulaHorizonSessions ?? 14
  const kappaP = halfLife > 0 ? Math.LN2 / halfLife : 0.05
  const anchorPrice = position.horizonBinding?.anchorPrice ?? market.costAnchor ?? position.targetPrice
  const opt = optimizeConditionalLadderWeights({
    side: position.side,
    spotPrice: market.markPrice,
    rungs: uniqueGeometric,
    targetPrice: position.targetPrice,
    stopPrice: position.stopPrice,
    anchorPrice,
    kappaP,
    muA: 0,
    sigmaAnnual: position.iv ?? market.annualVol ?? 0.4,
    barsPerYear: position.barsPerYear ?? 365,
    fundingRate: position.fundingRate ?? 0,
    feeRate: position.feeRate ?? 0.001,
    slippageRate: position.slippageRate ?? 0,
  })

  if (opt.allBlocked) {
    return {
      ...emptyPlan(),
      executionStatus: 'blocked',
      fallbackMode: opt.fallbackMode,
      conditionalLadder: opt,
    }
  }

  const activeRungs = uniqueGeometric
    .map((rung, idx) => ({ ...rung, weight: opt.weights[idx], metric: opt.rungMetrics[idx] }))
    .filter((rung) => rung.weight > 0)

  const primaryOrders = activeRungs
    .map((rung, index) =>
      orderRow({
        side: position.side,
        price: rung.limitPrice,
        targetPrice: position.targetPrice,
        exitTargetReturn: position.exitTargetReturn,
        stopPrice: position.stopPrice,
        horizonBinding: position.horizonBinding,
        notional: position.maxNotional * rung.weight,
        weight: rung.weight,
        metric: rung.metric,
        role: orderRole(position.side, index),
        reason: position.rule,
      }),
    )
    .filter(Boolean)

  return {
    buyOrders: position.side === 'buy' ? primaryOrders : [],
    sellOrders: position.side === 'sell' ? primaryOrders : [],
    primaryOrders,
    executionStatus: primaryOrders.length ? 'simulation-only' : 'blocked',
    fallbackMode: opt.fallbackMode,
    conditionalLadder: opt,
    sizingBasis: position.sizingBasis,
    invalidation: {
      lower: position.side === 'buy' ? position.stopPrice : market.costLow,
      upper: position.side === 'sell' ? position.stopPrice : market.costHigh,
    },
  }
}

export function emptyPosition(timing, account = {}) {
  return {
    action: timing?.action ?? '未触发',
    side: timing?.side ?? null,
    maxNotional: null,
    firstNotional: null,
    reserveCash: Math.max(Number(account.cash ?? account.capital) || 0, 0),
    riskBudget: null,
    riskBudgetPct: null,
    stopDistance: null,
    stopPrice: timing?.stop ?? null,
    targetPrice: timing?.target ?? null,
    exitTargetReturn: null,
    formulaHorizonSessions: null,
    horizonBinding: null,
    addToPrice: null,
    executionStatus: 'blocked',
    sizingBasis: null,
    rule: timing?.reason ?? '信号条件未触发。',
    missingInputs: [],
  }
}

export function emptyPlan() {
  return {
    buyOrders: [],
    sellOrders: [],
    primaryOrders: [],
    executionStatus: 'blocked',
    sizingBasis: null,
    invalidation: { lower: null, upper: null },
  }
}

function orderRow({
  side,
  price,
  targetPrice,
  exitTargetReturn,
  stopPrice,
  horizonBinding,
  notional,
  weight,
  metric,
  role,
  reason,
}) {
  const amount = price > 0 ? notional / price : 0
  const executionTarget = orderTargetPrice({ side, price, targetPrice, exitTargetReturn })
  const orderHorizonBinding = bindLimitOrderHorizon({
    side,
    limitPrice: price,
    targetPrice: executionTarget,
    binding: horizonBinding,
  })
  if (!orderHorizonBinding?.eligible) return null
  const expectedProfit = side === 'buy' ? (executionTarget - price) * amount : (price - executionTarget) * amount
  return {
    side,
    price,
    targetPrice: executionTarget,
    referenceTargetPrice: targetPrice,
    exitTargetReturn,
    stopPrice,
    formulaHorizonSessions: orderHorizonBinding.modelHorizonSessions,
    horizonBinding: orderHorizonBinding,
    notional,
    weight,
    conditionalWinProb: metric?.conditionalWinProb ?? null,
    netMarginalExpectation: metric?.netMarginalExpectation ?? null,
    amount,
    expectedProfit,
    role,
    reason,
    executionStatus: 'simulation-only',
  }
}

function bindLimitOrderHorizon({ side, limitPrice, targetPrice, binding }) {
  if (!binding?.eligible) return null
  if (binding.mode === 'explicit-scenario') {
    return {
      ...binding,
      cycleStartPrice: limitPrice,
      targetPrice,
      targetSource: 'explicit-scenario-limit-order-target',
      rederivedForLimitScenario: false,
    }
  }
  const expectedSide = side === 'buy' ? 'long' : side === 'sell' ? 'short' : null
  if (!expectedSide || binding.side !== expectedSide) return null
  const recovery = deriveRecoveryHorizon({
    cycleStartPrice: limitPrice,
    anchorPrice: binding.anchorPrice,
    targetPrice,
    halfLifeSessions: binding.halfLifeSessions,
    side: expectedSide,
    availableAt: binding.availableAt,
  })
  if (!recovery.eligible) return recovery
  return {
    ...binding,
    ...recovery,
    mode: 'formula-derived',
    targetSource:
      Math.abs(targetPrice - binding.targetPrice) <= Math.max(targetPrice, 1) * 1e-12
        ? binding.targetSource
        : 'limit-order-exit-target-within-frozen-anchor',
    rederivedForLimitScenario: true,
    executionAuthority: 'none',
  }
}

function orderTargetPrice({ side, price, targetPrice, exitTargetReturn }) {
  const fallback = Number.isFinite(targetPrice) ? targetPrice : price
  if (!Number.isFinite(price) || price <= 0) return fallback
  const pct = Math.max(Number(exitTargetReturn) || 0, 0)
  if (side === 'buy') return Math.max(fallback, price * (1 + pct))
  if (side === 'sell') return Math.min(fallback, price * Math.max(0.01, 1 - pct))
  return fallback
}

function orderRole(side, index) {
  return side === 'sell' ? `模拟卖出 ${index + 1}` : `模拟买入 ${index + 1}`
}

function deduplicateRungs(rungs, direction) {
  const sorted = rungs
    .filter((rung) => Number.isFinite(rung.limitPrice) && rung.limitPrice > 0)
    .sort((a, b) => (direction === 'desc' ? b.limitPrice - a.limitPrice : a.limitPrice - b.limitPrice))
  const unique = sorted.filter(
    (rung, index) => index === 0 || Math.abs(rung.limitPrice - sorted[index - 1].limitPrice) > 1e-9,
  )
  const weightSum = unique.reduce((sum, rung) => sum + rung.weight, 0)
  return weightSum > 0 ? unique.map((rung) => ({ ...rung, weight: rung.weight / weightSum })) : []
}
