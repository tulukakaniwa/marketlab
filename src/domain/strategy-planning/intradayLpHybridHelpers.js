import { estimateCumulativeFundingProxy } from '../formulas/core.js'
import { getDeltaBandCurvature, getDeltaBandCurvatureBleed, resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { frictionAdjustedCurvatureBleed, impulseRebalanceBuffer } from '../formulas/frontierMicrostructure.js'
import { uniswapV3Inventory } from '../formulas/lp.js'
import { getDeltaBands } from '../formulas/options.js'
import {
  detectIntradayPinSniperSignalAt,
  detectSqueezeBreakoutSignalAt,
  shouldExitPreSettlementDecay,
} from './intradayStrategySignals.js'
import { clampStopPrice, evaluateFeeBarrier, openTrendAtOpen, resolveMakerLadderEntry } from './makerLadderExecution.js'

const LP_ALLOCATION_WEIGHT = 0.55

export function resolvePerBarFundingCarry({ fundingCarryPerBar, fundingRate, perpTwap, spotTwap, annualBars }) {
  if (Number.isFinite(fundingCarryPerBar)) return Number(fundingCarryPerBar)
  const barHours = positive(annualBars) ? 8760 / annualBars : 0.25
  if (Number.isFinite(fundingRate)) return Number(fundingRate) * (barHours / 8)
  if (positive(perpTwap) && positive(spotTwap)) {
    const proxy = estimateCumulativeFundingProxy({ perpTwap, spotTwap, horizonHours: barHours })
    return proxy?.cumulativeFundingProxy ?? 0
  }
  return 0
}

export function buildTransitionBreakoutSignal({
  index,
  rows,
  states,
  resolvedFormulas,
  microPath,
  slotQuantiles,
  annualBars,
  feeRate,
  deltaHigh,
}) {
  const full = detectSqueezeBreakoutSignalAt({
    index,
    rows,
    states,
    formulaPath: resolvedFormulas,
    microPath,
    slotImpliedVolQuantiles: slotQuantiles,
    barsPerYear: annualBars,
    feeRate,
  })
  if (full) return full
  const row = rows[index]
  const market = states[index]
  const micro = microPath?.[index]
  if (!row || !market || !positive(market.costLow) || row.close <= market.costLow) return null
  const atrPct = micro?.deseasonalizedAtrPct || market.atrPercent || 0.01
  const maxRiskDistance = Math.min(Math.max(2.5 * atrPct, 0.025), 0.12)
  const stopPrice = clampStopPrice({
    side: 'buy',
    entryPrice: row.close,
    candidateStop: market.costLow,
    maxRiskDistance,
  })
  if (!stopPrice || !(stopPrice < row.close)) return null
  const risk = row.close - stopPrice
  if (!(risk > 0)) return null
  const displayTarget = Math.max(deltaHigh ?? 0, row.close + 2.5 * risk)
  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: row.close,
    targetPrice: displayTarget,
    stopPrice,
    side: 'buy',
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return null
  return {
    leg: 'session-squeeze-breakout',
    legLabel: '压缩突破',
    side: 'buy',
    signalIndex: index,
    signalDate: row.date,
    signalClose: row.close,
    costLow: market.costLow,
    stopPrice,
    targetPrice: null,
    displayTarget,
    trailMode: 'uncapped-cost-low-close',
    ratchetTrigger: row.close + 2.5 * risk,
    ratchetLockFraction: 0.15,
    horizonSessions: Math.max(12, (market.windowSpec?.cost ?? 12) * 2),
    feeBarrier: barrier,
    roundtripFeeRate: feeRate,
    maxRiskDistance,
  }
}

export function openNeutralLp(action, row, index) {
  const startPrice = positive(row?.open) ?? positive(row?.close)
  if (!startPrice || !(action.deltaHigh > action.deltaLow)) return null
  if (!(startPrice > action.deltaLow && startPrice < action.deltaHigh)) return null
  const entryInv = uniswapV3Inventory({
    markPrice: startPrice,
    lowerPrice: action.deltaLow,
    upperPrice: action.deltaHigh,
    liquidity: 1,
  })
  if (!entryInv || !(entryInv.value > 0)) return null
  return {
    entryIndex: index,
    entryDate: row.date,
    startPrice,
    lowerPrice: action.deltaLow,
    upperPrice: action.deltaHigh,
    entryLpValue: entryInv.value,
    hedgeToken0: entryInv.token0,
    capitalBasis: entryInv.value,
    positionWeight: LP_ALLOCATION_WEIGHT,
    accruedCarryQuote: 0,
    maxSessions: action.maxSessions,
  }
}

export function resolveLpFrontierMetrics({
  mark,
  bandCost,
  bandRatio,
  curvatureBleedPerBar = null,
  barVol = null,
  annualVol = null,
  barsPerYear = null,
  arbFriction = 0,
  rebalanceCost = 0,
}) {
  let sigmaBar = null
  if (Number.isFinite(barVol) && barVol >= 0) {
    sigmaBar = Number(barVol)
  } else if (Number.isFinite(annualVol) && annualVol >= 0) {
    const annualBars = resolveAnnualBars({ barsPerYear })
    if (annualBars) sigmaBar = Number(annualVol) / Math.sqrt(annualBars)
  }

  const hasExplicitBleed =
    curvatureBleedPerBar !== null &&
    curvatureBleedPerBar !== undefined &&
    Number.isFinite(curvatureBleedPerBar) &&
    curvatureBleedPerBar >= 0
  const rawBleed = hasExplicitBleed
    ? Number(curvatureBleedPerBar)
    : (getDeltaBandCurvatureBleed({ price: mark, cost: bandCost, ratio: bandRatio, barVol, annualVol, barsPerYear })
        ?.bleedRatePerBar ?? null)

  if (rawBleed === null) {
    return {
      rawBleed: null,
      effectiveBleed: null,
      deadzoneRatio: 0,
      attenuationFactor: 1,
      gammaNorm: 0,
      hysteresisBuffer: 0,
    }
  }

  const safeFriction = Number.isFinite(arbFriction) && arbFriction > 0 ? Number(arbFriction) : 0
  const friction =
    safeFriction > 0 && Number.isFinite(sigmaBar)
      ? frictionAdjustedCurvatureBleed({ curvatureBleed: rawBleed, sigmaBar, arbFriction: safeFriction })
      : null
  const curvature = getDeltaBandCurvature({ price: mark, cost: bandCost, ratio: bandRatio })
  const safeRebal = Number.isFinite(rebalanceCost) && rebalanceCost > 0 ? Number(rebalanceCost) : 0
  const rawBandValue =
    Number.isFinite(bandRatio) && bandRatio > 1
      ? (2 * Math.sqrt(mark * bandCost * bandRatio) - mark - bandCost) / (bandRatio - 1)
      : null
  const impulse = Number.isFinite(curvature)
    ? impulseRebalanceBuffer({
        price: mark,
        curvature,
        referenceValue: curvature < 0 && Number.isFinite(rawBandValue) && rawBandValue > 0 ? rawBandValue : mark,
        rebalanceCost: safeRebal,
      })
    : null

  return {
    rawBleed,
    effectiveBleed: friction ? friction.effectiveBleed : rawBleed,
    deadzoneRatio: friction?.deadzoneRatio ?? 0,
    attenuationFactor: friction?.attenuationFactor ?? 1,
    gammaNorm: impulse?.gammaNorm ?? 0,
    hysteresisBuffer: impulse?.hysteresisBuffer ?? 0,
  }
}

export function resolveLpExitReason({ lpPos, row, market, lpState, heldSessions, hysteresisBuffer = 0 }) {
  if (lpState.withdrawLp && lpState.mode === 'breakout-trend') return '破上轨撤池切趋势'
  if (row.close >= lpPos.upperPrice) return '出上界撤池'
  const safeHyst = Number.isFinite(hysteresisBuffer) && hysteresisBuffer > 0 ? Math.min(hysteresisBuffer, 0.25) : 0
  const softCostLow = market && positive(market.costLow) ? market.costLow * (1 - safeHyst) : null
  if (
    row.close <= lpPos.lowerPrice ||
    (softCostLow !== null && row.close < softCostLow) ||
    (lpState.withdrawLp && lpState.mode === 'pin-sniper')
  ) {
    return '破下轨撤池'
  }
  const inLpRange = row.close > lpPos.lowerPrice && row.close < lpPos.upperPrice
  if (!lpState.anchorsConverged && (heldSessions > 1 || !inLpRange)) return '状态切换撤池'
  if (heldSessions >= lpPos.maxSessions) return '收租结算'
  return null
}

export function accrueLpBarCarry(lpPos, row, netCarryPerBar) {
  const overlapLow = Math.max(row.low, lpPos.lowerPrice)
  const overlapHigh = Math.min(row.high, lpPos.upperPrice)
  const barSpan = Math.max(row.high - row.low, row.close * 1e-4)
  const inRangeFraction = overlapHigh > overlapLow ? (overlapHigh - overlapLow) / barSpan : 0
  if (inRangeFraction > 0 && netCarryPerBar > 0) {
    lpPos.accruedCarryQuote += lpPos.entryLpValue * netCarryPerBar * inRangeFraction
  }
}

export function markLpRaw(lpPos, markPrice, feeRate) {
  if (!positive(markPrice)) return 0
  const cur = uniswapV3Inventory({
    markPrice,
    lowerPrice: lpPos.lowerPrice,
    upperPrice: lpPos.upperPrice,
    liquidity: 1,
  })
  if (!cur) return 0
  const lpPnl = cur.value - lpPos.entryLpValue
  const hedgePnl = -lpPos.hedgeToken0 * (markPrice - lpPos.startPrice)
  return (lpPnl + hedgePnl + lpPos.accruedCarryQuote) / lpPos.capitalBasis - feeRate
}

export function finalizeLpTrade(lpPos, exit, feeRate) {
  const rawNet = markLpRaw(lpPos, exit.exitPrice, feeRate)
  return {
    leg: 'lp-carry-range',
    legLabel: 'LP收租',
    side: 'buy',
    signalDate: lpPos.entryDate,
    entryDate: lpPos.entryDate,
    entryPrice: lpPos.startPrice,
    exitDate: exit.exitDate,
    exitPrice: exit.exitPrice,
    stopPrice: lpPos.lowerPrice,
    targetPrice: lpPos.upperPrice,
    positionWeight: lpPos.positionWeight,
    heldSessions: exit.heldSessions,
    reason: exit.reason,
    rawNetReturn: rawNet,
    grossReturn: (rawNet + feeRate) * lpPos.positionWeight,
    netReturn: rawNet * lpPos.positionWeight,
  }
}

export function buildActiveLpHybridSnapshot({ mode, lpPos, spotPos, rows, states, feeRate }) {
  if (mode === 'lp-range' && lpPos) {
    return {
      leg: 'lp-carry-range',
      legLabel: 'LP对冲收租',
      side: 'buy',
      entryDate: lpPos.entryDate,
      entryPrice: lpPos.startPrice,
      stopPrice: lpPos.lowerPrice,
      targetPrice: lpPos.upperPrice,
      unrealizedNetReturn: markLpRaw(lpPos, rows.at(-1)?.close, feeRate) * lpPos.positionWeight,
    }
  }
  if (mode === 'spot-trade' && spotPos) {
    const lastClose = rows.at(-1)?.close ?? spotPos.entryPrice
    return {
      leg: spotPos.leg,
      legLabel: spotPos.legLabel,
      side: 'buy',
      entryDate: spotPos.entryDate,
      entryPrice: spotPos.entryPrice,
      stopPrice:
        spotPos.trailMode === 'uncapped-cost-low-close' && positive(states.at(-1)?.costLow)
          ? Math.max(spotPos.stopPrice, states.at(-1).costLow)
          : spotPos.stopPrice,
      initialStop: spotPos.initialStop ?? spotPos.stopPrice,
      targetPrice: spotPos.targetPrice,
      displayTarget: spotPos.displayTarget ?? null,
      trailMode: spotPos.trailMode,
      positionWeight: spotPos.positionWeight,
      unrealizedNetReturn: (lastClose / spotPos.entryPrice - 1 - spotPos.feeDrag) * spotPos.positionWeight,
    }
  }
  return null
}

export function applyPendingHybridAction({ mode, pendingAction, row, index, feeRate, lpPos, spotPos }) {
  if (mode === 'flat' && pendingAction && pendingAction.signalIndex === index - 1) {
    let nextMode = mode
    let nextLpPos = lpPos
    let nextSpotPos = spotPos
    if (pendingAction.kind === 'lp-carry') {
      nextLpPos = openNeutralLp(pendingAction, row, index)
      if (nextLpPos) nextMode = 'lp-range'
    } else if (pendingAction.kind === 'breakout-trend') {
      nextSpotPos = openTrendAtOpen(pendingAction.signal, row, index, feeRate)
      if (nextSpotPos) nextMode = 'spot-trade'
    } else if (pendingAction.kind === 'pin-sniper') {
      nextSpotPos = resolveMakerLadderEntry({ signal: pendingAction.signal, row, index, feeRate })
      if (nextSpotPos) nextMode = 'spot-trade'
    }
    return { mode: nextMode, lpPos: nextLpPos, spotPos: nextSpotPos, pendingAction: null }
  }
  if (pendingAction && pendingAction.signalIndex < index - 1) {
    return { mode, lpPos, spotPos, pendingAction: null }
  }
  return { mode, lpPos, spotPos, pendingAction }
}

export function resolveHybridDeltaCorridor({ row, market, micro, annualBars }) {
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
  return {
    iv,
    bands,
    deltaLow: bands?.long?.low ?? market?.costLow ?? row.close * 0.98,
    deltaHigh: bands?.long?.high ?? market?.costHigh ?? row.close * 1.02,
    expectedBarRange: positive(micro?.deseasonalizedAtr) ?? positive(market?.atr) ?? Math.max(0, row.high - row.low),
  }
}

export function dispatchFlatHybridSignal({
  lpState,
  index,
  rows,
  states,
  formulaPath,
  microPath,
  slotQuantiles,
  annualBars,
  feeRate,
  deltaLow,
  deltaHigh,
  market,
  resonanceContext,
}) {
  if (lpState.mode === 'breakout-trend') {
    const breakoutSig = buildTransitionBreakoutSignal({
      index,
      rows,
      states,
      resolvedFormulas: formulaPath,
      microPath,
      slotQuantiles,
      annualBars,
      feeRate,
      deltaHigh,
    })
    return breakoutSig ? { kind: 'breakout-trend', signalIndex: index, signal: breakoutSig } : null
  }
  if (lpState.mode === 'pin-sniper') {
    const pinSig = detectIntradayPinSniperSignalAt({
      index,
      rows,
      states,
      formulaPath,
      microPath,
      barsPerYear: annualBars,
      feeRate,
      resonanceContext,
    })
    return pinSig ? { kind: 'pin-sniper', signalIndex: index, signal: pinSig } : null
  }
  if (lpState.mode === 'lp-carry') {
    return {
      kind: 'lp-carry',
      signalIndex: index,
      deltaLow,
      deltaHigh,
      maxSessions: Math.max(8, market?.windowSpec?.cost ?? 12),
    }
  }
  return null
}

export function resolveHybridPreSettlementExit({ spotPos, index, row, prevRow, market, micro }) {
  if (spotPos.leg !== 'session-squeeze-breakout' || index <= spotPos.entryIndex) return null
  const minsToSettle = Number.isFinite(micro?.hoursToNextFundingSettlement)
    ? micro.hoursToNextFundingSettlement * 60
    : null
  const momentum = positive(prevRow?.close) ? (row.close - prevRow.close) / prevRow.close : 0
  if (
    !shouldExitPreSettlementDecay({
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
    return null
  }
  return {
    exitIndex: index,
    exitDate: row.date,
    exitPrice: row.close,
    reason: '结算前动量衰减平仓',
    heldSessions: index - spotPos.entryIndex + 1,
  }
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
