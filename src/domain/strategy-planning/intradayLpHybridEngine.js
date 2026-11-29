import { getDeltaBandCurvatureBleed, resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { uniswapV3Inventory } from '../formulas/lp.js'
import { getDeltaBands } from '../formulas/options.js'
import { buildFormulaPath } from '../formula-research/path/formulaPath.js'
import { buildCostPath, buildMarketStatePath } from '../market-data/cost.js'
import { analyzeIntradayMicrostructure } from '../market-data/intradayMicrostructure.js'
import {
  accrueLpBarCarry,
  buildActiveLpHybridSnapshot,
  buildTransitionBreakoutSignal,
  finalizeLpTrade,
  markLpRaw,
  openNeutralLp,
  resolveLpExitReason,
  resolvePerBarFundingCarry,
} from './intradayLpHybridHelpers.js'
import {
  buildCausalSlotImpliedVolQuantiles,
  detectIntradayPinSniperSignalAt,
  shouldExitPreSettlementDecay,
} from './intradayStrategySignals.js'
import { checkSpotExit, finalizeSpotTrade, openTrendAtOpen, resolveMakerLadderEntry } from './makerLadderExecution.js'

const LP_CARRY_BLEED_MULTIPLIER = 1.15

/**
 * Pure point-in-time state transition decision for Strategy 3 (intraday-lp-hybrid):
 * 1. Breakout above GetDelta.high (or confirmed upper cost band break) -> withdraw LP, enter Strategy 2
 * 2. Liquidation pin at/below GetDelta.low -> withdraw LP, enter Strategy 1 sqrt(P) ladder
 * 3. Converged dual anchors (UTC24h & 8h VWAP) + netCarry > 1.15 * curvatureBleed -> deploy neutral LP
 */
export function evaluateIntradayLpState({
  markPrice,
  utc24hVwap,
  funding8hVwap,
  deltaLow,
  deltaHigh,
  costLow: _costLow = null,
  costHigh = null,
  feeCarryPerBar = null,
  fundingCarryPerBar = 0,
  curvatureBleedPerBar = null,
  barVol = null,
  annualVol = null,
  barsPerYear = null,
  liquidity = 1,
  currentlyInLp = false,
  maxAnchorDivergence = null,
  slotVolumeRatio = 1,
  lpFeeTier = 0.0005,
  barRange = null,
} = {}) {
  const mark = positive(markPrice)
  const low = positive(deltaLow)
  const high = positive(deltaHigh)
  if (!mark || !low || !high || high <= low) {
    return {
      mode: 'flat',
      withdrawLp: Boolean(currentlyInLp),
      nextStrategyId: 'flat',
      carryToBleedRatio: null,
      netCarryPerBar: 0,
      curvatureBleedPerBar: null,
      anchorDivergence: null,
      anchorsConverged: false,
      lpInventory: null,
    }
  }

  const bandCost = Math.sqrt(low * high)
  const bandRatio = Math.sqrt(high / low)
  const resolvedBleed =
    curvatureBleedPerBar !== null &&
    curvatureBleedPerBar !== undefined &&
    Number.isFinite(curvatureBleedPerBar) &&
    curvatureBleedPerBar >= 0
      ? Number(curvatureBleedPerBar)
      : (getDeltaBandCurvatureBleed({ price: mark, cost: bandCost, ratio: bandRatio, barVol, annualVol, barsPerYear })
          ?.bleedRatePerBar ?? null)

  const volMult = Math.max(0.5, Math.min(Number(slotVolumeRatio) || 1, 3))
  const rangeTurnover = positive(barRange) ? Math.min(2, positive(barRange) / Math.max(high - low, mark * 1e-6)) : 0.5
  const feeCarry =
    feeCarryPerBar !== null && feeCarryPerBar !== undefined && Number.isFinite(feeCarryPerBar)
      ? Number(feeCarryPerBar)
      : lpFeeTier * rangeTurnover * volMult
  const fundingCarry = Number.isFinite(fundingCarryPerBar) ? Number(fundingCarryPerBar) : 0
  const netCarryPerBar = feeCarry + fundingCarry
  const carryToBleedRatio = positive(resolvedBleed) !== null ? netCarryPerBar / resolvedBleed : null

  const v24 = positive(utc24hVwap)
  const v8 = positive(funding8hVwap)
  const anchorMid = v24 && v8 ? 0.5 * (v24 + v8) : (v24 ?? v8 ?? mark)
  const anchorDivergence = v24 && v8 ? Math.abs(v24 - v8) / anchorMid : 0
  const bandHalfWidth = (high - low) / (2 * bandCost)
  const convergenceCap = positive(maxAnchorDivergence) ?? Math.min(0.5 * bandHalfWidth, 0.025)
  const anchorsConverged = anchorDivergence <= convergenceCap

  if (
    mark >= high ||
    (positive(costHigh) !== null && mark > positive(costHigh) && mark >= anchorMid * (1 + bandHalfWidth))
  ) {
    return {
      mode: 'breakout-trend',
      withdrawLp: Boolean(currentlyInLp),
      nextStrategyId: 'session-squeeze-breakout',
      carryToBleedRatio,
      netCarryPerBar,
      curvatureBleedPerBar: resolvedBleed,
      anchorDivergence,
      anchorsConverged,
      lpInventory: null,
    }
  }

  if (mark <= low) {
    return {
      mode: 'pin-sniper',
      withdrawLp: Boolean(currentlyInLp),
      nextStrategyId: 'intraday-pin-sniper',
      carryToBleedRatio,
      netCarryPerBar,
      curvatureBleedPerBar: resolvedBleed,
      anchorDivergence,
      anchorsConverged,
      lpInventory: null,
    }
  }

  const carryBeatsBleed =
    positive(resolvedBleed) !== null ? netCarryPerBar > LP_CARRY_BLEED_MULTIPLIER * resolvedBleed : netCarryPerBar > 0
  if (anchorsConverged && carryBeatsBleed) {
    const lpInventory = uniswapV3Inventory({ markPrice: mark, lowerPrice: low, upperPrice: high, liquidity })
    return {
      mode: 'lp-carry',
      withdrawLp: false,
      nextStrategyId: 'intraday-lp-hybrid',
      carryToBleedRatio,
      netCarryPerBar,
      curvatureBleedPerBar: resolvedBleed,
      anchorDivergence,
      anchorsConverged,
      lpInventory,
    }
  }

  return {
    mode: 'flat',
    withdrawLp: Boolean(currentlyInLp),
    nextStrategyId: 'flat',
    carryToBleedRatio,
    netCarryPerBar,
    curvatureBleedPerBar: resolvedBleed,
    anchorDivergence,
    anchorsConverged,
    lpInventory: null,
  }
}

/**
 * Full prefix-causal bar-by-bar state machine for Strategy 3 (intraday-lp-hybrid).
 */
export function evaluateIntradayLpHybrid({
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
    const micro = microPath[index]

    if (mode === 'flat' && pendingAction && pendingAction.signalIndex === index - 1) {
      if (pendingAction.kind === 'lp-carry') {
        lpPos = openNeutralLp(pendingAction, row, index)
        if (lpPos) mode = 'lp-range'
      } else if (pendingAction.kind === 'breakout-trend') {
        spotPos = openTrendAtOpen(pendingAction.signal, row, index, feeRate)
        if (spotPos) mode = 'spot-trade'
      } else if (pendingAction.kind === 'pin-sniper') {
        spotPos = resolveMakerLadderEntry({ signal: pendingAction.signal, row, index, feeRate })
        if (spotPos) mode = 'spot-trade'
      }
      pendingAction = null
    } else if (pendingAction && pendingAction.signalIndex < index - 1) {
      pendingAction = null
    }

    const v24 = positive(micro?.utc24hVwap)
    const v8 = positive(micro?.funding8hVwap)
    const anchorMid = v24 && v8 ? 0.5 * (v24 + v8) : (v24 ?? v8 ?? market?.costAnchor ?? row.close)
    const iv = positive(micro?.deseasonalizedVolatility) ?? positive(market?.annualVol) ?? 0.4
    const bands = getDeltaBands({
      entryPrice: anchorMid,
      horizonBars: Math.max(4, market?.windowSpec?.cost ?? 8),
      iv,
      deltaSlope: 0.5,
      barsPerYear: annualBars,
    })
    const deltaLow = bands?.long?.low ?? market?.costLow ?? row.close * 0.98
    const deltaHigh = bands?.long?.high ?? market?.costHigh ?? row.close * 1.02

    const expectedBarRange =
      positive(micro?.deseasonalizedAtr) ?? positive(market?.atr) ?? Math.max(0, row.high - row.low)

    const lpState = evaluateIntradayLpState({
      markPrice: row.close,
      utc24hVwap: micro?.utc24hVwap,
      funding8hVwap: micro?.funding8hVwap,
      deltaLow,
      deltaHigh,
      costLow: market?.costLow,
      costHigh: market?.costHigh,
      feeCarryPerBar,
      fundingCarryPerBar: resolvedFundingPerBar,
      barVol: bands?.barVol ?? null,
      annualVol: iv,
      barsPerYear: annualBars,
      currentlyInLp: mode === 'lp-range',
      slotVolumeRatio: micro?.slotVolumeRatio ?? 1,
      lpFeeTier: poolFeeTier,
      barRange: expectedBarRange,
    })

    let barStop = null
    let barTarget = null
    if (mode === 'lp-range' && lpPos) {
      accrueLpBarCarry(lpPos, row, lpState.netCarryPerBar)
      barStop = lpPos.lowerPrice
      barTarget = lpPos.upperPrice
      const heldSessions = index - lpPos.entryIndex + 1
      const exitReason = resolveLpExitReason({ lpPos, row, market, lpState, heldSessions })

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

        if (lpState.nextStrategyId === 'session-squeeze-breakout') {
          const breakoutSig = buildTransitionBreakoutSignal({
            index,
            rows,
            states: resolvedStates,
            resolvedFormulas: formulaPath,
            microPath,
            slotQuantiles,
            annualBars,
            feeRate,
            deltaHigh,
          })
          if (breakoutSig) pendingAction = { kind: 'breakout-trend', signalIndex: index, signal: breakoutSig }
        }
      }
    } else if (mode === 'spot-trade' && spotPos) {
      barStop =
        spotPos.trailMode === 'uncapped-cost-low-close' && positive(market?.costLow)
          ? Math.max(spotPos.stopPrice, market.costLow)
          : spotPos.stopPrice
      barTarget = spotPos.targetPrice ?? spotPos.displayTarget ?? null

      let spotExit = null
      if (spotPos.leg === 'session-squeeze-breakout' && index > spotPos.entryIndex) {
        const minsToSettle = Number.isFinite(micro?.hoursToNextFundingSettlement)
          ? micro.hoursToNextFundingSettlement * 60
          : null
        const momentum = positive(prevRow?.close) ? (row.close - prevRow.close) / prevRow.close : 0
        if (
          shouldExitPreSettlementDecay({
            entryPrice: spotPos.entryPrice,
            currentClose: row.close,
            costAnchor: market?.costAnchor,
            atr: market?.atr,
            atrPercent: micro?.deseasonalizedAtrPct ?? market?.atrPercent,
            costBandHalfWidth: micro?.costBandHalfWidth,
            minutesToSettlement: minsToSettle,
            momentum,
          })
        ) {
          spotExit = {
            exitIndex: index,
            exitDate: row.date,
            exitPrice: row.close,
            reason: '结算前动量衰减平仓',
            heldSessions: index - spotPos.entryIndex + 1,
          }
        }
      }
      if (!spotExit) spotExit = checkSpotExit(spotPos, row, market, index)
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
          ? (row.close / spotPos.entryPrice - 1 - spotPos.feeDrag) * spotPos.positionWeight
          : 0
    const currentEquity = realizedEquity * (1 + unrealized)
    peakEquity = Math.max(peakEquity, currentEquity)
    if (peakEquity > 0) maxDrawdown = Math.min(maxDrawdown, (currentEquity - peakEquity) / peakEquity)

    strategyPath[index] = {
      date: row.date,
      mode: lpState.mode,
      carryToBleedRatio: lpState.carryToBleedRatio,
      netCarryPerBar: lpState.netCarryPerBar,
      curvatureBleedPerBar: lpState.curvatureBleedPerBar,
      strategyStop: barStop,
      strategyTarget: barTarget,
      strategyEquity: currentEquity * 100,
      costAnchor: costPath[index]?.anchor ?? null,
    }

    if (
      mode === 'flat' &&
      !pendingAction &&
      index >= cooldownUntil &&
      index >= Math.max(12, market?.windowSpec?.cost ?? 12)
    ) {
      if (lpState.mode === 'breakout-trend') {
        const breakoutSig = buildTransitionBreakoutSignal({
          index,
          rows,
          states: resolvedStates,
          resolvedFormulas: formulaPath,
          microPath,
          slotQuantiles,
          annualBars,
          feeRate,
          deltaHigh,
        })
        if (breakoutSig) pendingAction = { kind: 'breakout-trend', signalIndex: index, signal: breakoutSig }
      } else if (lpState.mode === 'pin-sniper') {
        const pinSig = detectIntradayPinSniperSignalAt({
          index,
          rows,
          states: resolvedStates,
          formulaPath,
          microPath,
          barsPerYear: annualBars,
          feeRate,
          resonanceContext,
        })
        if (pinSig) pendingAction = { kind: 'pin-sniper', signalIndex: index, signal: pinSig }
      } else if (lpState.mode === 'lp-carry') {
        pendingAction = {
          kind: 'lp-carry',
          signalIndex: index,
          deltaLow,
          deltaHigh,
          maxSessions: Math.max(8, market?.windowSpec?.cost ?? 12),
        }
      }
    }
  }

  const activePosition = buildActiveLpHybridSnapshot({ mode, lpPos, spotPos, rows, states: resolvedStates, feeRate })
  const latestSignal = pendingAction
    ? {
        leg: pendingAction.kind,
        legLabel:
          pendingAction.kind === 'lp-carry'
            ? 'LP对冲收租'
            : pendingAction.kind === 'breakout-trend'
              ? '压缩突破'
              : '插针狙击',
        side: 'buy',
        signalDate: rows[pendingAction.signalIndex]?.date,
      }
    : null

  return { trades, activePosition, latestSignal, strategyPath, realizedEquity, maxDrawdown }
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
