import { resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { buildCostPath, buildMarketStatePath } from '../market-data/cost.js'
import { buildFormulaPath } from '../formula-research/path/formulaPath.js'
import { evaluateLpCarryTrendHybrid } from './alphaHybridEngine.js'
import {
  CHART_STRATEGY_CATALOG,
  buildMacroCostPath,
  detectStrategySignalAt,
  normalizeChartStrategyId,
} from './chartStrategySignals.js'
import {
  buildStrategyDiagnostics,
  buildStrategyMarkers,
  emptyStrategyResult,
  summarizeTrades,
} from './chartStrategySummary.js'
import { evaluateIntradayLpHybrid } from './intradayLpHybridEngine.js'
import { evaluateIntradaySpotStrategy } from './intradaySpotEngine.js'
import {
  checkSpotExit,
  clampStopPrice,
  computeConstantRiskWeight,
  finalizeSpotTrade,
  openTrendAtOpen,
} from './makerLadderExecution.js'

export { CHART_STRATEGY_CATALOG, normalizeChartStrategyId }

const RISK_BUDGET_PER_TRADE = 0.035

/**
 * Pure prefix-causal multi-strategy evaluator for interactive chart overlay & research verification.
 * Signal at bar t close -> entry at bar t+1 open; stop-first intrabar; constant risk-budget sizing.
 */
export function evaluateChartStrategy({
  strategyId = 'off',
  rows = [],
  costPath = null,
  formulaPath = null,
  marketStates = null,
  tradingDaysPerYear = null,
  barsPerYear = null,
  interval = null,
  microstructure = null,
  feeRate = 0.001,
  impactNodes = null,
  impactOverlay = null,
  lpReport = null,
  optionsReport = null,
  lpOnchain = null,
  lpWalls = null,
  gammaWalls = null,
  source = null,
  feeCarryPerBar = null,
  fundingCarryPerBar = null,
  perpTwap = null,
  spotTwap = null,
  fundingRate = null,
  poolFeeTier = 0.0005,
} = {}) {
  const id = normalizeChartStrategyId(strategyId)
  const meta = CHART_STRATEGY_CATALOG.find((item) => item.id === id) ?? CHART_STRATEGY_CATALOG[0]
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
  if (id === 'off' || !Array.isArray(rows) || rows.length < 10 || !annualBars) {
    return emptyStrategyResult(id, meta)
  }

  const drag = Number.isFinite(feeRate) && feeRate >= 0 && feeRate < 0.1 ? Number(feeRate) : 0.001
  const states =
    Array.isArray(marketStates) && marketStates.length === rows.length
      ? marketStates
      : buildMarketStatePath(rows, annualBars)
  const resolvedCosts =
    Array.isArray(costPath) && costPath.length >= rows.length ? costPath : buildCostPath(rows, null, annualBars)
  const resolvedFormulas =
    Array.isArray(formulaPath) && formulaPath.length === rows.length
      ? formulaPath
      : buildFormulaPath(rows, { barsPerYear: annualBars, tradingDaysPerYear: annualBars, interval })

  if (id === 'lp-carry-hybrid') {
    const hybrid = evaluateLpCarryTrendHybrid({
      rows,
      states,
      resolvedCosts,
      resolvedFormulas,
      tradingDaysPerYear: annualBars,
      barsPerYear: annualBars,
      feeRate: drag,
    })
    return assembleStrategyResult({ id, meta, drag, rows, ...hybrid })
  }

  if (id === 'intraday-lp-hybrid') {
    const hybrid = evaluateIntradayLpHybrid({
      rows,
      microstructure,
      states,
      resolvedCosts,
      resolvedFormulas,
      tradingDaysPerYear: annualBars,
      barsPerYear: annualBars,
      interval,
      feeRate: drag,
      feeCarryPerBar,
      fundingCarryPerBar,
      perpTwap,
      spotTwap,
      fundingRate,
      poolFeeTier,
      impactNodes,
      impactOverlay,
      lpReport,
      optionsReport,
      lpOnchain,
      lpWalls,
      gammaWalls,
      source,
    })
    return assembleStrategyResult({ id, meta, drag, rows, ...hybrid })
  }

  if (id === 'intraday-pin-sniper' || id === 'session-squeeze-breakout') {
    const spot = evaluateIntradaySpotStrategy({
      strategyId: id,
      rows,
      states,
      resolvedCosts,
      resolvedFormulas,
      microstructure,
      barsPerYear: annualBars,
      tradingDaysPerYear: annualBars,
      interval,
      feeRate: drag,
      resonanceContext: {
        impactNodes,
        impactOverlay,
        lpReport,
        optionsReport,
        lpOnchain,
        lpWalls,
        gammaWalls,
        source,
      },
    })
    return assembleStrategyResult({ id, meta, drag, rows, ...spot })
  }

  const macroPath = buildMacroCostPath(rows)
  const trades = []
  const strategyPath = new Array(rows.length)
  let openTrade = null
  let pendingSignal = null
  let realizedEquity = 1
  let peakEquity = 1
  let maxDrawdown = 0
  let cooldownUntil = 0

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const market = states[index]
    const formulaPoint = resolvedFormulas[index]

    if (!openTrade && pendingSignal && pendingSignal.signalIndex === index - 1) {
      if (pendingSignal.side === 'buy') {
        const candidate = openTrendAtOpen(pendingSignal, row, index, drag, {
          riskBudget: RISK_BUDGET_PER_TRADE,
          maxGapRatio: Math.max((pendingSignal.atr ?? 0.015) * 2.5, 0.045),
        })
        if (
          candidate &&
          (!positive(candidate.targetPrice) ||
            (candidate.entryPrice < candidate.targetPrice &&
              (candidate.targetPrice - candidate.entryPrice) / (candidate.entryPrice - candidate.stopPrice) >= 1.35))
        ) {
          openTrade = candidate
        }
      } else {
        openTrade = openShortAtOpen(pendingSignal, row, index, drag)
      }
      pendingSignal = null
    } else if (pendingSignal && pendingSignal.signalIndex < index - 1) {
      pendingSignal = null
    }

    let barStop = null
    let barTarget = null
    if (openTrade) {
      if (
        index > openTrade.entryIndex &&
        openTrade.trailMode === 'uncapped-cost-low-close' &&
        openTrade.side === 'buy' &&
        positive(formulaPoint?.deltaUpper) &&
        (!openTrade.displayTarget || formulaPoint.deltaUpper > openTrade.displayTarget)
      ) {
        openTrade.displayTarget = formulaPoint.deltaUpper
      }
      barStop =
        openTrade.trailMode === 'uncapped-cost-low-close' && positive(market?.costLow)
          ? Math.max(openTrade.stopPrice, market.costLow)
          : openTrade.stopPrice
      barTarget = openTrade.targetPrice ?? openTrade.displayTarget ?? null

      const exit =
        openTrade.side === 'buy' ? checkSpotExit(openTrade, row, market, index) : checkShortExit(openTrade, row, index)
      if (exit) {
        const closed =
          openTrade.side === 'buy' ? finalizeSpotTrade(openTrade, exit) : finalizeShortTrade(openTrade, exit, drag)
        trades.push(closed)
        realizedEquity *= 1 + closed.netReturn
        openTrade = null
        cooldownUntil = index + 1
      }
    }

    const unrealizedReturn = openTrade ? markUnrealizedReturn(openTrade, row.close, drag) : 0
    const currentEquity = realizedEquity * (1 + unrealizedReturn)
    peakEquity = Math.max(peakEquity, currentEquity)
    if (peakEquity > 0) maxDrawdown = Math.min(maxDrawdown, (currentEquity - peakEquity) / peakEquity)

    strategyPath[index] = {
      date: row.date,
      strategyStop: barStop,
      strategyTarget: barTarget,
      strategyEquity: currentEquity * 100,
      costAnchor: resolvedCosts[index]?.anchor ?? null,
    }

    if (!openTrade && index >= cooldownUntil) {
      pendingSignal = detectStrategySignalAt({
        strategyId: id,
        index,
        rows,
        marketStates: states,
        formulaPath: resolvedFormulas,
        macroPath,
        feeRate: drag,
      })
    }
  }

  const activePosition = openTrade ? snapshotOpenTrade(openTrade, rows.at(-1), states.at(-1), drag) : null
  return assembleStrategyResult({
    id,
    meta,
    drag,
    trades,
    activePosition,
    latestSignal: pendingSignal,
    strategyPath,
    realizedEquity,
    maxDrawdown,
    rows,
  })
}

function assembleStrategyResult({
  id,
  meta,
  drag,
  trades,
  activePosition,
  latestSignal = null,
  pendingSignal = null,
  resonance = null,
  strategyPath,
  realizedEquity,
  maxDrawdown,
  rows,
}) {
  const signal = latestSignal ?? pendingSignal
  const markers = buildStrategyMarkers({ trades, activePosition, pendingSignal: signal, rows })
  const summary = summarizeTrades({
    trades,
    realizedEquity,
    maxDrawdown,
    activePosition,
    pendingSignal: signal,
    feeRate: drag,
  })
  const diagnostics = buildStrategyDiagnostics({
    strategyPath,
    latestSignal: signal,
    activePosition,
    resonance,
    trades,
  })
  return {
    active: true,
    status: 'ready',
    strategyId: id,
    label: meta.label,
    shortLabel: meta.shortLabel,
    role: meta.role,
    feeRate: drag,
    intrabarPolicy: 'stop-first-conservative-when-both-hit',
    claimClass: 'scenario-proxy',
    executionAuthority: 'none',
    trades,
    activePosition,
    latestSignal: signal,
    ...(resonance ? { resonance } : {}),
    diagnostics,
    strategyPath,
    markers,
    summary,
  }
}

function openShortAtOpen(signal, row, index, drag) {
  const open = positive(row?.open) ?? positive(row?.close)
  if (!open || open >= signal.stopPrice || (positive(signal.targetPrice) && open <= signal.targetPrice)) return null
  const rebasedStop = clampStopPrice({
    side: 'sell',
    entryPrice: open,
    candidateStop: signal.stopPrice,
    maxRiskDistance: positive(signal.maxRiskDistance) ?? 0.12,
  })
  const risk = rebasedStop - open
  if (!(risk > 0) || (open - signal.targetPrice) / risk < 1.35) return null
  const positionWeight = computeConstantRiskWeight({
    riskBudget: RISK_BUDGET_PER_TRADE,
    entryPrice: open,
    stopPrice: rebasedStop,
  })
  return {
    ...signal,
    entryIndex: index,
    entryDate: row.date,
    entryPrice: open,
    stopPrice: rebasedStop,
    initialStop: rebasedStop,
    positionWeight,
    breakevenLocked: false,
    feeDrag: drag,
  }
}

function checkShortExit(trade, row, index) {
  const heldSessions = index - trade.entryIndex + 1
  if (row.high >= trade.stopPrice) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: Math.max(row.open, trade.stopPrice),
      reason: trade.breakevenLocked ? '锁利平空' : '止损离场',
      heldSessions,
    }
  }
  if (positive(trade.targetPrice) && row.low <= trade.targetPrice) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: Math.min(row.open, trade.targetPrice),
      reason: '目标止盈',
      heldSessions,
    }
  }
  if (!trade.breakevenLocked && positive(trade.ratchetTrigger) && row.low <= trade.ratchetTrigger) {
    const lockFrac = trade.ratchetLockFraction ?? 0.38
    const lockedStop = trade.entryPrice * (1 - trade.feeDrag) - Math.max(trade.entryPrice - row.low, 0) * lockFrac
    if (row.close < lockedStop) {
      trade.stopPrice = Math.min(trade.stopPrice, lockedStop)
      trade.breakevenLocked = true
    }
  }
  if (heldSessions >= trade.horizonSessions) {
    return { exitIndex: index, exitDate: row.date, exitPrice: row.close, reason: '周期到期', heldSessions }
  }
  return null
}

function finalizeShortTrade(trade, exit, drag) {
  const rawGross = (trade.entryPrice - exit.exitPrice) / trade.entryPrice
  const weight = trade.positionWeight ?? 1
  return {
    leg: trade.leg,
    legLabel: trade.legLabel,
    side: 'sell',
    signalDate: trade.signalDate,
    entryDate: trade.entryDate,
    entryPrice: trade.entryPrice,
    exitDate: exit.exitDate,
    exitPrice: exit.exitPrice,
    stopPrice: trade.stopPrice,
    initialStop: trade.initialStop ?? trade.stopPrice,
    targetPrice: trade.targetPrice ?? trade.displayTarget ?? null,
    positionWeight: weight,
    heldSessions: exit.heldSessions,
    reason: exit.reason,
    rawNetReturn: rawGross - drag,
    grossReturn: rawGross * weight,
    netReturn: (rawGross - drag) * weight,
  }
}

function markUnrealizedReturn(trade, closePrice, drag) {
  if (!positive(closePrice)) return 0
  const gross =
    trade.side === 'buy' ? closePrice / trade.entryPrice - 1 : (trade.entryPrice - closePrice) / trade.entryPrice
  return (gross - drag) * (trade.positionWeight ?? 1)
}

function snapshotOpenTrade(trade, lastRow, lastMarket, drag) {
  const mark = lastRow?.close ?? trade.entryPrice
  const liveStop =
    trade.trailMode === 'uncapped-cost-low-close' && positive(lastMarket?.costLow)
      ? Math.max(trade.stopPrice, lastMarket.costLow)
      : trade.stopPrice
  return {
    leg: trade.leg,
    legLabel: trade.legLabel,
    side: trade.side,
    entryDate: trade.entryDate,
    entryPrice: trade.entryPrice,
    stopPrice: liveStop,
    initialStop: trade.initialStop ?? trade.stopPrice,
    targetPrice: trade.targetPrice,
    displayTarget: trade.displayTarget ?? null,
    trailMode: trade.trailMode,
    breakevenLocked: trade.breakevenLocked,
    unrealizedNetReturn: markUnrealizedReturn(trade, mark, drag),
  }
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
