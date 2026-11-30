import { estimateCumulativeFundingProxy } from '../formulas/core.js'
import { getDeltaBandCurvature, getDeltaBandCurvatureBleed, resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { frictionAdjustedCurvatureBleed, impulseRebalanceBuffer } from '../formulas/frontierMicrostructure.js'
import { uniswapV3Inventory } from '../formulas/lp.js'
import { evaluateDualLedgerCarry } from './dualPhysicalLedger.js'
import {
  buildTransitionBreakoutSignal,
  dispatchFlatHybridSignal,
  resolveHybridDeltaCorridor,
  resolveHybridPreSettlementExit,
} from './intradayLpHybridSignals.js'
import {
  computeQueuePenetrationFill,
  openTrendAtOpen,
  resolveLiveTrailingStop,
  resolveMakerLadderEntry,
} from './makerLadderExecution.js'

export {
  buildTransitionBreakoutSignal,
  dispatchFlatHybridSignal,
  resolveHybridDeltaCorridor,
  resolveHybridPreSettlementExit,
}

const LP_ALLOCATION_WEIGHT = 0.55

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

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

export function openNeutralLp(action, row, index) {
  const startPrice = positive(row?.open) ?? positive(row?.close)
  if (!startPrice || !(action.deltaHigh > action.deltaLow)) return null
  if (!(startPrice > action.deltaLow && startPrice < action.deltaHigh)) return null
  const ledgerMode = action.ledgerMode === 'onchain-v3-hedged' ? 'onchain-v3-hedged' : 'cex-perp-mm'
  if (ledgerMode === 'cex-perp-mm') {
    return {
      ledgerMode,
      entryIndex: index,
      entryDate: row.date,
      startPrice,
      lowerPrice: action.deltaLow,
      upperPrice: action.deltaHigh,
      entryLpValue: startPrice,
      hedgeToken0: 0,
      capitalBasis: startPrice,
      positionWeight: LP_ALLOCATION_WEIGHT,
      accruedCarryQuote: 0,
      mmCashQuote: 0,
      mmInventoryUnits: 0,
      mmExplicitCarryMode: Boolean(action.hasExplicitCarry),
      maxSessions: action.maxSessions,
    }
  }
  const entryInv = uniswapV3Inventory({
    markPrice: startPrice,
    lowerPrice: action.deltaLow,
    upperPrice: action.deltaHigh,
    liquidity: 1,
  })
  if (!entryInv || !(entryInv.value > 0)) return null
  return {
    ledgerMode,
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
  if (lpState.withdrawLp && lpState.mode === 'breakout-trend') return '破轨撤池切趋势'
  if (lpState.withdrawLp && lpState.mode === 'pin-sniper') return '破轨撤池切插针'
  if (lpState.withdrawLp && lpState.mode === 'flat' && lpState.ledger?.bleed?.jumpTriggered) return '跳跃流血撤池'
  const safeHyst = Number.isFinite(hysteresisBuffer) && hysteresisBuffer > 0 ? Math.min(hysteresisBuffer, 0.25) : 0
  const hystFactor = 1 + safeHyst
  const softCostHigh = market && positive(market.costHigh) ? market.costHigh * hystFactor : null
  const softCostLow = market && positive(market.costLow) ? market.costLow / hystFactor : null
  if (row.close >= lpPos.upperPrice || (softCostHigh !== null && row.close > softCostHigh)) {
    return '出上界撤池'
  }
  if (row.close <= lpPos.lowerPrice || (softCostLow !== null && row.close < softCostLow)) {
    return '破下轨撤池'
  }
  const inLpRange = row.close > lpPos.lowerPrice && row.close < lpPos.upperPrice
  if (!lpState.anchorsConverged && (!inLpRange || (heldSessions >= 5 && (lpState.netCarryPerBar ?? 0) <= 0))) {
    return '状态切换撤池'
  }
  if (heldSessions >= lpPos.maxSessions) return '收租结算'
  return null
}

export function accrueLpBarCarry(lpPos, row, netCarryPerBar, ledger = null, atrWick = null) {
  const overlapLow = Math.max(row.low, lpPos.lowerPrice)
  const overlapHigh = Math.min(row.high, lpPos.upperPrice)
  const barSpan = Math.max(row.high - row.low, row.close * 1e-4)
  const inRangeFraction = overlapHigh > overlapLow ? (overlapHigh - overlapLow) / barSpan : 0
  if (!(inRangeFraction > 0)) return
  if (lpPos.ledgerMode === 'onchain-v3-hedged' && ledger) {
    const jumpBleedRate =
      ledger.ledgerMode === 'onchain-v3-hedged' &&
      ledger.bleed?.jumpTriggered &&
      (ledger.sigmaJumpBar ?? 0) > 0 &&
      row.close > 0
        ? (ledger.bleed?.jumpBleed ?? 0) / row.close
        : 0
    const realizedCarry =
      (ledger.poolFeeCarry ?? 0) -
      jumpBleedRate -
      (ledger.hedgeTakerCost ?? 0) -
      (ledger.gasFriction ?? 0) +
      (ledger.fundingCashflow ?? 0)
    lpPos.accruedCarryQuote += lpPos.entryLpValue * realizedCarry * inRangeFraction
    return
  }
  if (lpPos.ledgerMode === 'cex-perp-mm' && !lpPos.mmExplicitCarryMode && ledger) {
    const quoteOpen = positive(row.open) ?? positive(row.close)
    const halfSpread = positive(ledger.halfSpread) ?? 0.002
    const makerFee = Number.isFinite(ledger.makerFeeRate) ? ledger.makerFeeRate : 0.00035
    if (quoteOpen) {
      const maxUnits = lpPos.capitalBasis / lpPos.startPrice
      const invRatio = maxUnits > 0 ? Math.max(-1, Math.min(1, lpPos.mmInventoryUnits / maxUnits)) : 0
      const corridorCenter = Math.sqrt(lpPos.lowerPrice * lpPos.upperPrice)
      const anchoredMid = Math.sqrt(quoteOpen * corridorCenter)
      // OU-anchored Avellaneda-Stoikov reservation mid: buys below equilibrium, sells above equilibrium
      const reservationMid = anchoredMid * (1 - 0.55 * invRatio * halfSpread)
      const quoteBid = Math.min(quoteOpen * (1 - makerFee * 1.2), reservationMid * (1 - halfSpread))
      const quoteAsk = Math.max(quoteOpen * (1 + makerFee * 1.2), reservationMid * (1 + halfSpread))
      const bidFill = computeQueuePenetrationFill({ side: 'buy', limitPrice: quoteBid, bar: row, atrWick })
      const askFill = computeQueuePenetrationFill({ side: 'sell', limitPrice: quoteAsk, bar: row, atrWick })
      const buyFrac = Math.max(0, 0.45 * (1 - invRatio)) * bidFill * inRangeFraction
      const sellFrac = Math.max(0, 0.45 * (1 + invRatio)) * askFill * inRangeFraction
      if (buyFrac > 0) {
        const buyNotional = buyFrac * lpPos.capitalBasis
        lpPos.mmInventoryUnits += buyNotional / quoteBid
        lpPos.mmCashQuote -= buyNotional * (1 + makerFee)
      }
      if (sellFrac > 0) {
        const sellNotional = sellFrac * lpPos.capitalBasis
        lpPos.mmInventoryUnits -= sellNotional / quoteAsk
        lpPos.mmCashQuote += sellNotional * (1 - makerFee)
      }
      // Perp funding cashflow on short-perp / delta-neutral leg
      const fundingRate = Number.isFinite(ledger.fundingCashflow) ? ledger.fundingCashflow : 0
      lpPos.mmCashQuote += lpPos.capitalBasis * fundingRate * inRangeFraction
      return
    }
  }
  if (Number.isFinite(netCarryPerBar)) {
    lpPos.accruedCarryQuote += lpPos.entryLpValue * netCarryPerBar * inRangeFraction
  }
}

export function markLpRaw(lpPos, markPrice, feeRate, exitReason = null) {
  if (!positive(markPrice)) return 0
  if (lpPos.ledgerMode === 'cex-perp-mm') {
    if (!lpPos.mmExplicitCarryMode && Number.isFinite(lpPos.mmCashQuote)) {
      const unwindFeeRate = exitReason === '收租结算' || exitReason === null ? feeRate * 0.35 : feeRate
      const residualNotional = Math.abs(lpPos.mmInventoryUnits * markPrice)
      const netPnlQuote = lpPos.mmCashQuote + lpPos.mmInventoryUnits * markPrice - residualNotional * unwindFeeRate
      return netPnlQuote / lpPos.capitalBasis
    }
    const unwindFactor = exitReason === '收租结算' || exitReason === null ? 0.35 : 0.65
    return lpPos.accruedCarryQuote / lpPos.capitalBasis - feeRate * unwindFactor
  }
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
  const isStatefulMm =
    lpPos.ledgerMode === 'cex-perp-mm' && !lpPos.mmExplicitCarryMode && Number.isFinite(lpPos.mmCashQuote)
  const effectiveExitFee = isStatefulMm
    ? (Math.abs(lpPos.mmInventoryUnits * exit.exitPrice) / lpPos.capitalBasis) *
      (exit.reason === '收租结算' ? feeRate * 0.35 : feeRate)
    : lpPos.ledgerMode === 'cex-perp-mm'
      ? feeRate * (exit.reason === '收租结算' ? 0.35 : 0.65)
      : feeRate
  const rawNet = markLpRaw(lpPos, exit.exitPrice, feeRate, exit.reason)
  return {
    leg: 'lp-carry-range',
    legLabel: lpPos.ledgerMode === 'cex-perp-mm' ? '双边做市收租' : 'LP收租',
    ledgerMode: lpPos.ledgerMode,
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
    grossReturn: (rawNet + effectiveExitFee) * lpPos.positionWeight,
    netReturn: rawNet * lpPos.positionWeight,
  }
}

export function buildActiveLpHybridSnapshot({ mode, lpPos, spotPos, rows, states, feeRate }) {
  if (mode === 'lp-range' && lpPos) {
    return {
      leg: 'lp-carry-range',
      legLabel: lpPos.ledgerMode === 'cex-perp-mm' ? 'CEX双边做市收租' : 'LP对冲收租',
      ledgerMode: lpPos.ledgerMode,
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
    const lastMarket = states.at(-1)
    const side = spotPos.side === 'sell' ? 'sell' : 'buy'
    const liveStop = resolveLiveTrailingStop(spotPos, lastMarket)
    const gross =
      side === 'sell' ? (spotPos.entryPrice - lastClose) / spotPos.entryPrice : lastClose / spotPos.entryPrice - 1
    return {
      leg: spotPos.leg,
      legLabel: spotPos.legLabel,
      side,
      entryDate: spotPos.entryDate,
      entryPrice: spotPos.entryPrice,
      stopPrice: liveStop,
      initialStop: spotPos.initialStop ?? spotPos.stopPrice,
      targetPrice: spotPos.targetPrice,
      displayTarget: spotPos.displayTarget ?? null,
      trailMode: spotPos.trailMode,
      positionWeight: spotPos.positionWeight,
      unrealizedNetReturn: (gross - spotPos.feeDrag) * spotPos.positionWeight,
    }
  }
  return null
}

export function applyPendingHybridAction({
  mode,
  pendingAction,
  row,
  index,
  feeRate,
  lpPos,
  spotPos,
  market = null,
  micro = null,
}) {
  if (mode === 'flat' && pendingAction && pendingAction.signalIndex === index - 1) {
    let nextMode = mode
    let nextLpPos = lpPos
    let nextSpotPos = spotPos
    const sigmaYzBar = positive(market?.yangZhangSigmaBar) ?? positive(pendingAction.signal?.sigmaYzBar) ?? 0
    if (pendingAction.kind === 'lp-carry') {
      nextLpPos = openNeutralLp(pendingAction, row, index)
      if (nextLpPos) nextMode = 'lp-range'
    } else if (pendingAction.kind === 'breakout-trend') {
      nextSpotPos = openTrendAtOpen(pendingAction.signal, row, index, feeRate, { sigmaYzBar })
      if (nextSpotPos) nextMode = 'spot-trade'
    } else if (pendingAction.kind === 'pin-sniper') {
      nextSpotPos = resolveMakerLadderEntry({
        signal: pendingAction.signal,
        row,
        index,
        feeRate,
        sigmaYzBar,
        atrWick: positive(micro?.deseasonalizedAtr) ?? positive(market?.atr),
      })
      if (nextSpotPos) nextMode = 'spot-trade'
    }
    return { mode: nextMode, lpPos: nextLpPos, spotPos: nextSpotPos, pendingAction: null }
  }
  if (pendingAction && pendingAction.signalIndex < index - 1) {
    return { mode, lpPos, spotPos, pendingAction: null }
  }
  return { mode, lpPos, spotPos, pendingAction }
}

export function computeHybridSpotUnrealized(spotPos, closePrice) {
  if (!spotPos || !positive(closePrice)) return 0
  const gross =
    spotPos.side === 'sell'
      ? (spotPos.entryPrice - closePrice) / spotPos.entryPrice
      : closePrice / spotPos.entryPrice - 1
  return (gross - spotPos.feeDrag) * spotPos.positionWeight
}

export function resolveDualLedgerForState(params) {
  return evaluateDualLedgerCarry({
    ...params,
    markPrice: params.mark,
    deltaLow: params.low,
    deltaHigh: params.high,
  })
}
