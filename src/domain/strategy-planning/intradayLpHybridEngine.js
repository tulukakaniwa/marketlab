import { resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { buildFormulaPath } from '../formula-research/path/formulaPath.js'
import { buildCostPath, buildMarketStatePath } from '../market-data/cost.js'
import { analyzeIntradayMicrostructure } from '../market-data/intradayMicrostructure.js'
import { computeCausalJumpParams } from './dualPhysicalLedger.js'
import {
  accrueLpBarCarry,
  applyPendingHybridAction,
  buildActiveLpHybridSnapshot,
  computeHybridSpotUnrealized,
  dispatchFlatHybridSignal,
  finalizeLpTrade,
  markLpRaw,
  resolveHybridDeltaCorridor,
  resolveHybridPreSettlementExit,
  resolveLpExitReason,
  resolvePerBarFundingCarry,
} from './intradayLpHybridHelpers.js'
import { evaluateIntradayLpState } from './intradayLpHybridState.js'
import { buildCausalSlotImpliedVolQuantiles } from './intradayStrategySignals.js'
import { checkSpotExit, finalizeSpotTrade, resolveLiveTrailingStop } from './makerLadderExecution.js'

export { evaluateIntradayLpState }

const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)

/**
 * Full prefix-causal bidirectional state machine for Strategy 3 (intraday-lp-hybrid).
 */
export function evaluateIntradayLpHybrid({
  ledgerMode = 'cex-perp-mm',
  rows,
  microstructure = null,
  states = null,
  resolvedCosts = null,
  resolvedFormulas = null,
  tradingDaysPerYear = null,
  barsPerYear = null,
  interval = null,
  feeRate = 0.001,
  feeCarryPerBar = null,
  fundingCarryPerBar = null,
  perpTwap = null,
  spotTwap = null,
  fundingRate = null,
  poolFeeTier = 0.0005,
  impactNodes = null,
  impactOverlay = null,
  lpReport = null,
  optionsReport = null,
  lpOnchain = null,
  lpWalls = null,
  gammaWalls = null,
  source = null,
  arbFriction = null,
  rebalanceCost = null,
} = {}) {
  const resolvedMode = ledgerMode === 'onchain-v3-hedged' ? 'onchain-v3-hedged' : 'cex-perp-mm'
  const resolvedArbFriction =
    arbFriction !== null && arbFriction !== undefined
      ? arbFriction
      : resolvedMode === 'cex-perp-mm'
        ? feeRate * 0.35
        : 0
  const resolvedRebalanceCost =
    rebalanceCost !== null && rebalanceCost !== undefined ? rebalanceCost : resolvedMode === 'cex-perp-mm' ? feeRate : 0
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
  const slotQuantiles = buildCausalSlotImpliedVolQuantiles(rows, resolvedStates, microPath, annualBars)
  const resolvedFundingPerBar = resolvePerBarFundingCarry({
    fundingCarryPerBar,
    fundingRate,
    perpTwap,
    spotTwap,
    annualBars,
  })
  const resonanceContext = {
    impactNodes,
    impactOverlay,
    lpReport,
    optionsReport,
    lpOnchain,
    lpWalls,
    gammaWalls,
    source,
  }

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
    const market = resolvedStates[index]
    const prevMarket = index > 0 ? resolvedStates[index - 1] : null
    const micro = microPath[index]

    const applied = applyPendingHybridAction({
      mode,
      pendingAction,
      row,
      index,
      feeRate,
      lpPos,
      spotPos,
      market,
      micro,
    })
    mode = applied.mode
    lpPos = applied.lpPos
    spotPos = applied.spotPos
    pendingAction = applied.pendingAction

    const { iv, bands, deltaLow, deltaHigh, expectedBarRange } = resolveHybridDeltaCorridor({
      row,
      market,
      micro,
      annualBars,
    })
    const jumpAnnualVol = pos(prevMarket?.yangZhangAnnualVol) ?? pos(prevMarket?.annualVol) ?? iv
    const { nextPrice, sigmaDiffBar, sigmaJumpBar } = computeCausalJumpParams({
      row,
      prevRow,
      sigmaDiffBar: bands?.barVol ?? market?.yangZhangSigmaBar,
      annualVol: iv,
      jumpAnnualVol,
      barsPerYear: annualBars,
    })
    const lpState = evaluateIntradayLpState({
      ledgerMode: resolvedMode,
      markPrice: row.close,
      utc24hVwap: micro?.utc24hVwap,
      funding8hVwap: micro?.funding8hVwap,
      deltaLow,
      deltaHigh,
      costLow: market?.costLow,
      costHigh: market?.costHigh,
      feeCarryPerBar,
      fundingCarryPerBar: resolvedFundingPerBar,
      bar: row,
      atrWick: expectedBarRange,
      barVol: bands?.barVol ?? null,
      annualVol: iv,
      barsPerYear: annualBars,
      nextPrice,
      sigmaDiffBar,
      sigmaJumpBar,
      currentlyInLp: mode === 'lp-range',
      slotVolumeRatio: micro?.slotVolumeRatio ?? 1,
      poolFeeTier,
      feeRate,
      barRange: expectedBarRange,
      arbFriction: resolvedArbFriction,
      rebalanceCost: resolvedRebalanceCost,
    })

    let barStop = null
    let barTarget = null
    if (mode === 'lp-range' && lpPos) {
      accrueLpBarCarry(lpPos, row, lpState.netCarryPerBar, lpState.ledger, expectedBarRange)
      barStop = lpPos.lowerPrice
      barTarget = lpPos.upperPrice
      const heldSessions = index - lpPos.entryIndex + 1
      const exitReason = resolveLpExitReason({
        lpPos,
        row,
        market,
        lpState,
        heldSessions,
        hysteresisBuffer: lpState.hysteresisBuffer,
      })
      if (exitReason) {
        const closedLp = finalizeLpTrade(
          lpPos,
          { exitDate: row.date, exitPrice: row.close, heldSessions, reason: exitReason },
          feeRate,
        )
        trades.push(closedLp)
        realizedEquity *= 1 + closedLp.netReturn
        lpPos = null
        mode = 'flat'
        cooldownUntil = index
        if (lpState.mode === 'breakout-trend' || lpState.mode === 'pin-sniper') {
          const nextAction = dispatchFlatHybridSignal({
            lpState,
            index,
            rows,
            states: resolvedStates,
            formulaPath,
            microPath,
            slotQuantiles,
            annualBars,
            feeRate,
            fundingRate: Number.isFinite(fundingRate) ? fundingRate : 0,
            deltaLow,
            deltaHigh,
            market,
            resonanceContext,
            ledgerMode: resolvedMode,
            hasExplicitCarry: feeCarryPerBar !== null && feeCarryPerBar !== undefined,
            fromLpBreach: true,
          })
          if (nextAction) pendingAction = nextAction
        }
      }
    } else if (mode === 'spot-trade' && spotPos) {
      barStop = resolveLiveTrailingStop(spotPos, market)
      barTarget = spotPos.targetPrice ?? spotPos.displayTarget ?? null
      const spotExit =
        resolveHybridPreSettlementExit({ spotPos, index, row, prevRow, market, micro }) ??
        checkSpotExit(spotPos, row, market, index)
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
        ? markLpRaw(lpPos, row.close, feeRate) * lpPos.positionWeight
        : mode === 'spot-trade' && spotPos
          ? computeHybridSpotUnrealized(spotPos, row.close)
          : 0
    const currentEquity = realizedEquity * (1 + unrealized)
    peakEquity = Math.max(peakEquity, currentEquity)
    if (peakEquity > 0) maxDrawdown = Math.min(maxDrawdown, (currentEquity - peakEquity) / peakEquity)

    strategyPath[index] = {
      date: row.date,
      mode: lpState.mode,
      ledgerMode: resolvedMode,
      carryToBleedRatio: lpState.carryToBleedRatio,
      netCarryPerBar: lpState.netCarryPerBar,
      curvatureBleedPerBar: lpState.curvatureBleedPerBar,
      strategyStop: barStop,
      strategyTarget: barTarget,
      strategyEquity: currentEquity * 100,
      costAnchor: costPath[index]?.anchor ?? null,
      bleedAttenuationFactor: lpState.bleedAttenuationFactor,
      hysteresisBuffer: lpState.hysteresisBuffer,
    }

    if (
      mode === 'flat' &&
      !pendingAction &&
      index >= cooldownUntil &&
      index >= Math.max(12, market?.windowSpec?.cost ?? 12)
    ) {
      pendingAction = dispatchFlatHybridSignal({
        lpState,
        index,
        rows,
        states: resolvedStates,
        formulaPath,
        microPath,
        slotQuantiles,
        annualBars,
        feeRate,
        fundingRate: Number.isFinite(fundingRate) ? fundingRate : 0,
        deltaLow,
        deltaHigh,
        market,
        resonanceContext,
        ledgerMode: resolvedMode,
        hasExplicitCarry: feeCarryPerBar !== null && feeCarryPerBar !== undefined,
      })
    }
  }

  const activePosition = buildActiveLpHybridSnapshot({ mode, lpPos, spotPos, rows, states: resolvedStates, feeRate })
  const latestSignal = pendingAction
    ? {
        leg: pendingAction.kind,
        legLabel:
          pendingAction.kind === 'lp-carry'
            ? resolvedMode === 'cex-perp-mm'
              ? 'CEX双边做市'
              : 'LP对冲做市'
            : (pendingAction.signal?.legLabel ?? (pendingAction.kind === 'breakout-trend' ? '压缩突破' : '偏离承接')),
        side: pendingAction.signal?.side ?? 'buy',
        signalDate: rows[pendingAction.signalIndex]?.date,
      }
    : null

  return { trades, activePosition, latestSignal, ledgerMode: resolvedMode, strategyPath, realizedEquity, maxDrawdown }
}
