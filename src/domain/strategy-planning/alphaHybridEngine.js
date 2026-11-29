import { resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { buildMacroCostPath, detectStrategySignalAt } from './chartStrategySignals.js'
import {
  buildActiveAlphaHybridSnapshot,
  checkAlphaLpExit,
  computeHybridSpotUnrealizedAlpha,
  detectAlphaHybridOpportunity,
  finalizeAlphaLpPosition,
  liveHybridTrailingStopAlpha,
  markAlphaLpRaw,
  openAlphaDeltaHedgedLp,
  stepAlphaLpBar,
} from './alphaHybridHelpers.js'
import { checkSpotExit, finalizeSpotTrade, openTrendAtOpen, resolveMakerLadderEntry } from './makerLadderExecution.js'

const DEFAULT_POOL_FEE_TIER = 0.0015
const positive = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)

/**
 * Prefix-causal bidirectional Regime-Switched Engine (`lp-carry-hybrid`):
 * - Uses strict Dual Physical Ledger ('cex-perp-mm' default vs 'onchain-v3-hedged')
 * - Dispatches bidirectional breakout/breakdown and repair/fade signals
 */
export function evaluateLpCarryTrendHybrid({
  ledgerMode = 'cex-perp-mm',
  rows,
  states,
  resolvedCosts,
  resolvedFormulas,
  tradingDaysPerYear,
  barsPerYear = null,
  feeRate,
  fundingRate = 0,
  poolFeeTier = DEFAULT_POOL_FEE_TIER,
}) {
  const resolvedMode = ledgerMode === 'onchain-v3-hedged' ? 'onchain-v3-hedged' : 'cex-perp-mm'
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
  const macroPath = buildMacroCostPath(rows)
  const trades = []
  const strategyPath = new Array(rows.length)

  let mode = 'flat'
  let lpPos = null
  let spotPos = null
  let pendingAction = null
  let realizedEquity = 1
  let peakEquity = 1
  let maxDrawdown = 0
  let cooldownUntil = 0

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const prevRow = index > 0 ? rows[index - 1] : null
    const market = states[index]
    const prevMarket = index > 0 ? states[index - 1] : null
    const formulaPoint = resolvedFormulas[index]
    const macro = macroPath[index]

    if (mode === 'flat' && pendingAction && pendingAction.signalIndex === index - 1) {
      const sigmaYzBar = positive(market?.yangZhangSigmaBar) ?? positive(pendingAction.signal?.sigmaYzBar) ?? 0
      if (pendingAction.kind === 'lp-range') {
        lpPos = openAlphaDeltaHedgedLp(pendingAction, row, index, resolvedMode)
        if (lpPos) mode = 'lp-range'
      } else if (pendingAction.kind === 'maker-repair') {
        spotPos = resolveMakerLadderEntry({ signal: pendingAction.signal, row, index, feeRate, sigmaYzBar })
        if (spotPos) mode = 'spot-trade'
      } else if (pendingAction.kind === 'trend-breakout') {
        spotPos = openTrendAtOpen(pendingAction.signal, row, index, feeRate, { sigmaYzBar })
        if (spotPos) mode = 'spot-trade'
      }
      pendingAction = null
    } else if (pendingAction && pendingAction.signalIndex < index - 1) {
      pendingAction = null
    }

    let barStop = null
    let barTarget = null

    if (mode === 'lp-range' && lpPos) {
      const barLedger = stepAlphaLpBar(lpPos, row, market, {
        resolvedMode,
        poolFeeTier,
        feeRate,
        fundingRate,
        annualBars,
        prevRow,
        prevMarket,
      })
      barStop = lpPos.lowerPrice
      barTarget = lpPos.upperPrice

      const lpExit = checkAlphaLpExit(lpPos, row, market, macro, index, barLedger)
      if (lpExit) {
        const closedLp = finalizeAlphaLpPosition(lpPos, lpExit, feeRate)
        trades.push(closedLp)
        realizedEquity *= 1 + closedLp.netReturn
        lpPos = null
        mode = 'flat'
        cooldownUntil = index

        if (lpExit.triggerBreakout && market && macro) {
          const breakoutSig = detectStrategySignalAt({
            strategyId: 'vol-breakout',
            index,
            rows,
            marketStates: states,
            formulaPath: resolvedFormulas,
            macroPath,
            feeRate,
          })
          if (breakoutSig) pendingAction = { kind: 'trend-breakout', signalIndex: index, signal: breakoutSig }
        }
      }
    }

    if (mode === 'spot-trade' && spotPos) {
      if (spotPos.trailMode === 'uncapped-cost-low-close' && positive(formulaPoint?.deltaUpper)) {
        if (!spotPos.displayTarget || formulaPoint.deltaUpper > spotPos.displayTarget) {
          spotPos.displayTarget = formulaPoint.deltaUpper
        }
      } else if (spotPos.trailMode === 'uncapped-cost-high-close' && positive(formulaPoint?.deltaLower)) {
        if (!spotPos.displayTarget || formulaPoint.deltaLower < spotPos.displayTarget) {
          spotPos.displayTarget = formulaPoint.deltaLower
        }
      }
      barStop = liveHybridTrailingStopAlpha(spotPos, market)
      barTarget = spotPos.targetPrice ?? spotPos.displayTarget ?? null

      const spotExit = checkSpotExit(spotPos, row, market, index)
      if (spotExit) {
        const closedSpot = finalizeSpotTrade(spotPos, spotExit)
        trades.push(closedSpot)
        realizedEquity *= 1 + closedSpot.netReturn
        spotPos = null
        mode = 'flat'
        cooldownUntil = index + 1
      }
    }

    const unrealized =
      mode === 'lp-range' && lpPos
        ? markAlphaLpRaw(lpPos, row.close, feeRate) * lpPos.positionWeight
        : mode === 'spot-trade' && spotPos
          ? computeHybridSpotUnrealizedAlpha(spotPos, row.close)
          : 0
    const currentEquity = realizedEquity * (1 + unrealized)
    peakEquity = Math.max(peakEquity, currentEquity)
    if (peakEquity > 0) maxDrawdown = Math.min(maxDrawdown, (currentEquity - peakEquity) / peakEquity)

    strategyPath[index] = {
      date: row.date,
      ledgerMode: resolvedMode,
      strategyStop: barStop,
      strategyTarget: barTarget,
      strategyEquity: currentEquity * 100,
      costAnchor: resolvedCosts[index]?.anchor ?? null,
    }

    if (mode === 'flat' && !pendingAction && index >= cooldownUntil) {
      pendingAction = detectAlphaHybridOpportunity({
        resolvedMode,
        index,
        rows,
        states,
        resolvedFormulas,
        macroPath,
        annualBars,
        feeRate,
        fundingRate,
        poolFeeTier,
      })
    }
  }

  const activePosition = buildActiveAlphaHybridSnapshot({ mode, lpPos, spotPos, rows, states, feeRate })
  const latestSignal = pendingAction
    ? {
        leg: pendingAction.kind,
        legLabel:
          pendingAction.kind === 'lp-range'
            ? resolvedMode === 'cex-perp-mm'
              ? 'CEX双边做市收租'
              : 'LP对冲收租'
            : (pendingAction.signal?.legLabel ?? (pendingAction.kind === 'trend-breakout' ? '压缩突破' : '梯队低吸')),
        side: pendingAction.signal?.side ?? 'buy',
        signalDate: rows[pendingAction.signalIndex]?.date,
      }
    : null

  return { trades, activePosition, latestSignal, ledgerMode: resolvedMode, strategyPath, realizedEquity, maxDrawdown }
}
