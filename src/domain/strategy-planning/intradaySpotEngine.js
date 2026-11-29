import { resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { buildFormulaPath } from '../formula-research/path/formulaPath.js'
import { buildCostPath, buildMarketStatePath } from '../market-data/cost.js'
import { analyzeIntradayMicrostructure } from '../market-data/intradayMicrostructure.js'
import {
  buildCausalSlotImpliedVolQuantiles,
  detectIntradayPinSniperSignalAt,
  detectSqueezeBreakoutSignalAt,
  shouldExitPreSettlementDecay,
} from './intradayStrategySignals.js'
import { checkSpotExit, finalizeSpotTrade, openTrendAtOpen, resolveMakerLadderEntry } from './makerLadderExecution.js'

/**
 * Evaluate causal bar-by-bar spot strategy loop for 'intraday-pin-sniper' or 'session-squeeze-breakout'.
 */
export function evaluateIntradaySpotStrategy({
  strategyId,
  rows,
  states = null,
  resolvedCosts = null,
  resolvedFormulas = null,
  microstructure = null,
  barsPerYear = null,
  tradingDaysPerYear = null,
  interval = null,
  feeRate = 0.001,
  resonanceContext = null,
} = {}) {
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
  const resolvedStates =
    Array.isArray(states) && states.length === rows.length ? states : buildMarketStatePath(rows, annualBars)
  const costPath =
    Array.isArray(resolvedCosts) && resolvedCosts.length >= rows.length
      ? resolvedCosts
      : buildCostPath(rows, null, annualBars)
  const formulaPath =
    Array.isArray(resolvedFormulas) && resolvedFormulas.length === rows.length
      ? resolvedFormulas
      : buildFormulaPath(rows, { barsPerYear: annualBars, tradingDaysPerYear: annualBars, interval })
  const microPath =
    Array.isArray(microstructure) && microstructure.length === rows.length
      ? microstructure
      : analyzeIntradayMicrostructure(rows, { interval, barsPerYear: annualBars, marketStates: resolvedStates }).path
  const slotQuantiles =
    strategyId === 'session-squeeze-breakout'
      ? buildCausalSlotImpliedVolQuantiles(rows, resolvedStates, microPath, annualBars)
      : null

  const trades = []
  const strategyPath = new Array(rows.length)
  let openTrade = null
  let pendingSignal = null
  let realizedEquity = 1
  let peakEquity = 1
  let maxDrawdown = 0
  let cooldownUntil = 0
  let latestResonance = null

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const prevRow = index > 0 ? rows[index - 1] : null
    const market = resolvedStates[index]
    const formulaPoint = formulaPath[index]
    const micro = microPath[index]

    if (!openTrade && pendingSignal && pendingSignal.signalIndex === index - 1) {
      openTrade =
        strategyId === 'intraday-pin-sniper'
          ? resolveMakerLadderEntry({ signal: pendingSignal, row, index, feeRate })
          : openTrendAtOpen(pendingSignal, row, index, feeRate)
      pendingSignal = null
    } else if (pendingSignal && pendingSignal.signalIndex < index - 1) {
      pendingSignal = null
    }

    let barStop = null
    let barTarget = null
    if (openTrade) {
      if (
        openTrade.trailMode === 'uncapped-cost-low-close' &&
        index > openTrade.entryIndex &&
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

      let exit = null
      if (strategyId === 'session-squeeze-breakout' && index > openTrade.entryIndex) {
        const minsToSettle = Number.isFinite(micro?.hoursToNextFundingSettlement)
          ? micro.hoursToNextFundingSettlement * 60
          : null
        const momentum = positive(prevRow?.close) ? (row.close - prevRow.close) / prevRow.close : 0
        if (
          shouldExitPreSettlementDecay({
            entryPrice: openTrade.entryPrice,
            currentClose: row.close,
            costAnchor: market?.costAnchor,
            atr: market?.atr,
            atrPercent: micro?.deseasonalizedAtrPct ?? market?.atrPercent,
            costBandHalfWidth: micro?.costBandHalfWidth,
            minutesToSettlement: minsToSettle,
            momentum,
          })
        ) {
          exit = {
            exitIndex: index,
            exitDate: row.date,
            exitPrice: row.close,
            reason: '结算前动量衰减平仓',
            heldSessions: index - openTrade.entryIndex + 1,
          }
        }
      }
      if (!exit) exit = checkSpotExit(openTrade, row, market, index)
      if (exit) {
        const closed = finalizeSpotTrade(openTrade, exit)
        trades.push(closed)
        realizedEquity *= 1 + closed.netReturn
        openTrade = null
        cooldownUntil = index + 1
      }
    }

    const unrealized = openTrade
      ? (row.close / openTrade.entryPrice - 1 - openTrade.feeDrag) * openTrade.positionWeight
      : 0
    const currentEquity = realizedEquity * (1 + unrealized)
    peakEquity = Math.max(peakEquity, currentEquity)
    if (peakEquity > 0) maxDrawdown = Math.min(maxDrawdown, (currentEquity - peakEquity) / peakEquity)

    let signalResonance = null
    if (!openTrade && index >= cooldownUntil) {
      pendingSignal =
        strategyId === 'intraday-pin-sniper'
          ? detectIntradayPinSniperSignalAt({
              index,
              rows,
              states: resolvedStates,
              formulaPath,
              microPath,
              barsPerYear: annualBars,
              feeRate,
              resonanceContext,
            })
          : detectSqueezeBreakoutSignalAt({
              index,
              rows,
              states: resolvedStates,
              formulaPath,
              microPath,
              slotImpliedVolQuantiles: slotQuantiles,
              barsPerYear: annualBars,
              feeRate,
            })
      if (pendingSignal?.resonance) {
        signalResonance = pendingSignal.resonance
        if (pendingSignal.resonance.hasResonance || !latestResonance) {
          latestResonance = pendingSignal.resonance
        }
      }
    }

    strategyPath[index] = {
      date: row.date,
      strategyStop: barStop,
      strategyTarget: barTarget,
      strategyEquity: currentEquity * 100,
      costAnchor: costPath[index]?.anchor ?? null,
      ...(signalResonance ? { resonance: signalResonance, hasResonance: Boolean(signalResonance.hasResonance) } : {}),
    }
  }

  const activePosition = openTrade ? snapshotSpotPosition(openTrade, rows.at(-1), resolvedStates.at(-1)) : null
  return {
    trades,
    activePosition,
    latestSignal: pendingSignal,
    resonance: latestResonance,
    strategyPath,
    realizedEquity,
    maxDrawdown,
  }
}

function snapshotSpotPosition(trade, lastRow, lastMarket) {
  const mark = lastRow?.close ?? trade.entryPrice
  const liveStop =
    trade.trailMode === 'uncapped-cost-low-close' && positive(lastMarket?.costLow)
      ? Math.max(trade.stopPrice, lastMarket.costLow)
      : trade.stopPrice
  return {
    leg: trade.leg,
    legLabel: trade.legLabel,
    side: 'buy',
    entryDate: trade.entryDate,
    entryPrice: trade.entryPrice,
    stopPrice: liveStop,
    initialStop: trade.initialStop ?? trade.stopPrice,
    targetPrice: trade.targetPrice,
    displayTarget: trade.displayTarget ?? null,
    trailMode: trade.trailMode,
    positionWeight: trade.positionWeight,
    breakevenLocked: trade.breakevenLocked,
    unrealizedNetReturn: (mark / trade.entryPrice - 1 - trade.feeDrag) * trade.positionWeight,
    ...(trade.resonance ? { resonance: trade.resonance } : {}),
  }
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
