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
  finalizeSpotTrade,
  openTrendAtOpen,
  resolveLiveTrailingStop,
  resolveMakerLadderEntry,
} from './makerLadderExecution.js'

export { CHART_STRATEGY_CATALOG, normalizeChartStrategyId }

const RISK_BUDGET_PER_TRADE = 0.025

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

const liveTrailingStop = resolveLiveTrailingStop

function markUnrealizedReturn(trade, closePrice, drag) {
  if (!positive(closePrice)) return 0
  const gross =
    trade.side === 'buy' ? closePrice / trade.entryPrice - 1 : (trade.entryPrice - closePrice) / trade.entryPrice
  return (gross - (trade.feeDrag ?? drag)) * (trade.positionWeight ?? 1)
}

function snapshotOpenTrade(trade, lastRow, lastMarket, drag) {
  const mark = lastRow?.close ?? trade.entryPrice
  return {
    leg: trade.leg,
    legLabel: trade.legLabel,
    side: trade.side,
    entryDate: trade.entryDate,
    entryPrice: trade.entryPrice,
    stopPrice: liveTrailingStop(trade, lastMarket),
    initialStop: trade.initialStop ?? trade.stopPrice,
    targetPrice: trade.targetPrice,
    displayTarget: trade.displayTarget ?? null,
    trailMode: trade.trailMode,
    breakevenLocked: trade.breakevenLocked,
    unrealizedNetReturn: markUnrealizedReturn(trade, mark, drag),
  }
}

/**
 * Pure prefix-causal multi-strategy evaluator for interactive chart overlay & research verification.
 * Signal at bar t close -> entry at bar t+1 open; stop-first intrabar; YZ gap-floored risk sizing.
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
  ledgerMode = 'cex-perp-mm',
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
      ledgerMode,
      rows,
      states,
      resolvedCosts,
      resolvedFormulas,
      tradingDaysPerYear: annualBars,
      barsPerYear: annualBars,
      feeRate: drag,
      fundingRate: Number.isFinite(fundingRate) ? fundingRate : 0,
      poolFeeTier,
    })
    return assembleStrategyResult({ id, meta, drag, rows, ...hybrid })
  }

  if (id === 'intraday-lp-hybrid') {
    const hybrid = evaluateIntradayLpHybrid({
      ledgerMode,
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
      fundingRate: Number.isFinite(fundingRate) ? fundingRate : 0,
      resonanceContext: { impactNodes, impactOverlay, lpReport, optionsReport, lpOnchain, lpWalls, gammaWalls, source },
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
      const sigmaYzBar = positive(market?.yangZhangSigmaBar) ?? positive(pendingSignal.sigmaYzBar) ?? 0
      const isMakerMeanRev =
        pendingSignal.leg === 'structural-repair' ||
        pendingSignal.leg === 'overextension-fade' ||
        (Array.isArray(pendingSignal.rungs) && pendingSignal.rungs.length > 0)
      if (isMakerMeanRev) {
        openTrade = resolveMakerLadderEntry({
          signal: pendingSignal,
          row,
          index,
          feeRate: drag,
          riskBudget: RISK_BUDGET_PER_TRADE,
          sigmaYzBar,
          atrWick: positive(market?.atr),
        })
      } else {
        const candidate = openTrendAtOpen(pendingSignal, row, index, drag, {
          riskBudget: RISK_BUDGET_PER_TRADE,
          maxGapRatio: Math.max((pendingSignal.atr ?? 0.015) * 2.5, 0.045),
          sigmaYzBar,
        })
        if (candidate) {
          const validRr =
            !positive(candidate.targetPrice) ||
            (candidate.side === 'buy'
              ? candidate.entryPrice < candidate.targetPrice &&
                (candidate.targetPrice - candidate.entryPrice) / (candidate.entryPrice - candidate.stopPrice) >= 1.35
              : candidate.entryPrice > candidate.targetPrice &&
                (candidate.entryPrice - candidate.targetPrice) / (candidate.stopPrice - candidate.entryPrice) >= 1.35)
          if (validRr) openTrade = candidate
        }
      }
      pendingSignal = null
    } else if (pendingSignal && pendingSignal.signalIndex < index - 1) {
      pendingSignal = null
    }

    let barStop = null
    let barTarget = null
    if (openTrade) {
      if (index > openTrade.entryIndex) {
        if (
          openTrade.trailMode === 'uncapped-cost-low-close' &&
          openTrade.side === 'buy' &&
          positive(formulaPoint?.deltaUpper) &&
          (!openTrade.displayTarget || formulaPoint.deltaUpper > openTrade.displayTarget)
        ) {
          openTrade.displayTarget = formulaPoint.deltaUpper
        } else if (
          openTrade.trailMode === 'uncapped-cost-high-close' &&
          openTrade.side === 'sell' &&
          positive(formulaPoint?.deltaLower) &&
          (!openTrade.displayTarget || formulaPoint.deltaLower < openTrade.displayTarget)
        ) {
          openTrade.displayTarget = formulaPoint.deltaLower
        }
      }
      barStop = liveTrailingStop(openTrade, market)
      barTarget = openTrade.targetPrice ?? openTrade.displayTarget ?? null

      const exit = checkSpotExit(openTrade, row, market, index)
      if (exit) {
        const closed = finalizeSpotTrade(openTrade, exit)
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
    strategyPath,
    rows,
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
