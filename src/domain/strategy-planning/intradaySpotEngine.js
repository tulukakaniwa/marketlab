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

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function liveTrailingStop(trade, market) {
  if (trade.trailMode === 'uncapped-cost-low-close' && positive(market?.costLow)) {
    return Math.max(trade.stopPrice, market.costLow)
  }
  if (trade.trailMode === 'uncapped-cost-high-close' && positive(market?.costHigh)) {
    return Math.min(trade.stopPrice, market.costHigh)
  }
  return trade.stopPrice
}

function directionalUnrealized(trade, closePrice) {
  if (!positive(closePrice)) return 0
  const gross =
    trade.side === 'sell' ? (trade.entryPrice - closePrice) / trade.entryPrice : closePrice / trade.entryPrice - 1
  return (gross - trade.feeDrag) * trade.positionWeight
}

/**
 * Evaluate causal bar-by-bar bidirectional strategy loop for 'intraday-pin-sniper' or 'session-squeeze-breakout'.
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
  fundingRate = 0,
  slippageRate = 0,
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
      const sigmaYzBar = positive(market?.yangZhangSigmaBar) ?? positive(pendingSignal.sigmaYzBar) ?? 0
      openTrade =
        strategyId === 'intraday-pin-sniper'
          ? resolveMakerLadderEntry({
              signal: pendingSignal,
              row,
              index,
              feeRate,
              sigmaYzBar,
              slippageRate,
              atrWick: positive(micro?.deseasonalizedAtr) ?? positive(market?.atr),
            })
          : openTrendAtOpen(pendingSignal, row, index, feeRate, { sigmaYzBar, slippageRate })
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
          positive(formulaPoint?.deltaUpper) &&
          (!openTrade.displayTarget || formulaPoint.deltaUpper > openTrade.displayTarget)
        ) {
          openTrade.displayTarget = formulaPoint.deltaUpper
        } else if (
          openTrade.trailMode === 'uncapped-cost-high-close' &&
          positive(formulaPoint?.deltaLower) &&
          (!openTrade.displayTarget || formulaPoint.deltaLower < openTrade.displayTarget)
        ) {
          openTrade.displayTarget = formulaPoint.deltaLower
        }
      }
      barStop = liveTrailingStop(openTrade, market)
      barTarget = openTrade.targetPrice ?? openTrade.displayTarget ?? null

      let exit = null
      if (strategyId === 'session-squeeze-breakout' && index > openTrade.entryIndex) {
        const minsToSettle = Number.isFinite(micro?.hoursToNextFundingSettlement)
          ? micro.hoursToNextFundingSettlement * 60
          : null
        const momentum = positive(prevRow?.close) ? (row.close - prevRow.close) / prevRow.close : 0
        if (
          shouldExitPreSettlementDecay({
            side: openTrade.side,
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

    const unrealized = openTrade ? directionalUnrealized(openTrade, row.close) : 0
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
              fundingRate,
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
  return {
    leg: trade.leg,
    legLabel: trade.legLabel,
    side: trade.side === 'sell' ? 'sell' : 'buy',
    entryDate: trade.entryDate,
    entryPrice: trade.entryPrice,
    stopPrice: liveTrailingStop(trade, lastMarket),
    initialStop: trade.initialStop ?? trade.stopPrice,
    targetPrice: trade.targetPrice,
    displayTarget: trade.displayTarget ?? null,
    trailMode: trade.trailMode,
    positionWeight: trade.positionWeight,
    breakevenLocked: trade.breakevenLocked,
    unrealizedNetReturn: directionalUnrealized(trade, mark),
    ...(trade.resonance ? { resonance: trade.resonance } : {}),
  }
}
