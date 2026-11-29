import { capitalEfficiency, uniswapV3Inventory } from '../formulas/core.js'
import { getDeltaBands } from '../formulas/options.js'
import { detectStrategySignalAt } from './chartStrategySignals.js'
import { computeCausalJumpParams, evaluateDualLedgerCarry } from './dualPhysicalLedger.js'

const LP_ALLOCATION_CAP = 0.55
const LP_CARRY_BLEED_MULTIPLIER = 1.15

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

export function computeHybridSpotUnrealizedAlpha(spotPos, closePrice) {
  if (!spotPos || !positive(closePrice)) return 0
  const gross =
    spotPos.side === 'sell'
      ? (spotPos.entryPrice - closePrice) / spotPos.entryPrice
      : closePrice / spotPos.entryPrice - 1
  return (gross - spotPos.feeDrag) * spotPos.positionWeight
}

export function liveHybridTrailingStopAlpha(spotPos, market) {
  if (spotPos.trailMode === 'uncapped-cost-low-close' && positive(market?.costLow)) {
    return Math.max(spotPos.stopPrice, market.costLow)
  }
  if (spotPos.trailMode === 'uncapped-cost-high-close' && positive(market?.costHigh)) {
    return Math.min(spotPos.stopPrice, market.costHigh)
  }
  return spotPos.stopPrice
}

export function detectAlphaHybridOpportunity({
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
}) {
  const breakout = detectStrategySignalAt({
    strategyId: 'vol-breakout',
    index,
    rows,
    marketStates: states,
    formulaPath: resolvedFormulas,
    macroPath,
    feeRate,
  })
  if (breakout) return { kind: 'trend-breakout', signalIndex: index, signal: breakout }

  const repairOrFade =
    detectStrategySignalAt({
      strategyId: 'structural-repair',
      index,
      rows,
      marketStates: states,
      formulaPath: resolvedFormulas,
      macroPath,
      feeRate,
    }) ??
    detectStrategySignalAt({
      strategyId: 'overextension-fade',
      index,
      rows,
      marketStates: states,
      formulaPath: resolvedFormulas,
      macroPath,
      feeRate,
    })
  if (repairOrFade) return { kind: 'maker-repair', signalIndex: index, signal: repairOrFade }

  const market = states[index]
  const row = rows[index]
  const macro = macroPath[index]
  const fp = resolvedFormulas[index]
  if (!market || !row || !macro || !annualBars || index < Math.max(20, market.windowSpec?.cost ?? 16)) return null

  const b = Math.max(
    market.costAnchor > 0 && market.costHigh > market.costAnchor
      ? (market.costHigh - market.costAnchor) / market.costAnchor
      : 0,
    positive(market.yangZhangAnnualVol)
      ? market.yangZhangAnnualVol / Math.sqrt(annualBars)
      : positive(market.annualVol)
        ? market.annualVol / Math.sqrt(annualBars)
        : (positive(market.atrPercent) ?? 0.01),
    0.005,
  )

  const anchorDivergedInTrend =
    (market.costAnchor > macro.anchor * (1 + 0.25 * b) && macro.slope > 0) ||
    (market.costAnchor < macro.anchor / (1 + 0.25 * b) && macro.slope < 0)
  if (anchorDivergedInTrend) return null

  const inCostBand = row.close > market.costLow * (1 + 0.2 * b) && row.close < market.costHigh / (1 + 0.2 * b)
  const convergedAnchors = Math.abs(Math.log(market.costAnchor / macro.anchor)) <= Math.max(1.8 * b, 0.04)
  const flatOrMildSlope = Math.abs(macro.slope) <= Math.max(0.85 * b, 0.02)
  const mr = fp?.fieldStates?.formulaHorizonSessions?.context?.meanReversion
  const meanReverting = !mr || (mr.isMeanReverting && mr.arCoefficient > 0.1 && mr.arCoefficient < 0.9)
  if (!(inCostBand && convergedAnchors && flatOrMildSlope && meanReverting)) return null

  const iv = positive(market.yangZhangAnnualVol) ?? positive(market.annualVol) ?? b * Math.sqrt(annualBars)
  const horizonBars = Math.max(8, market.windowSpec?.cost ?? 12)
  const bands = getDeltaBands({
    entryPrice: row.close,
    horizonBars,
    iv,
    deltaSlope: 0.5,
    barsPerYear: annualBars,
  })
  if (!bands?.long?.low || !bands?.long?.high || bands.long.high <= bands.long.low) return null

  const rangeWidth = Math.min((bands.long.high - bands.long.low) / (2 * bands.long.cost), 0.3)
  if (!(rangeWidth > 0 && rangeWidth < 1)) return null
  const ce = capitalEfficiency({ rangeWidth, skew: 1 })?.efficiency ?? 2
  const prevRow = index > 0 ? rows[index - 1] : null
  const prevMarket = index > 0 ? states[index - 1] : null
  const jumpAnnualVol = positive(prevMarket?.yangZhangAnnualVol) ?? positive(prevMarket?.annualVol) ?? iv
  const expectedBarRange =
    (positive(prevMarket?.yangZhangSigmaBar) ?? bands.barVol) * (positive(prevRow?.close) ?? row.close)
  const { nextPrice, sigmaDiffBar, sigmaJumpBar } = computeCausalJumpParams({
    row,
    prevRow,
    sigmaDiffBar: bands.barVol,
    annualVol: iv,
    jumpAnnualVol,
    barsPerYear: annualBars,
  })
  const ledger = evaluateDualLedgerCarry({
    ledgerMode: resolvedMode,
    markPrice: row.close,
    deltaLow: bands.long.low,
    deltaHigh: bands.long.high,
    bar: row,
    barRange: expectedBarRange,
    barVol: bands.barVol,
    annualVol: iv,
    barsPerYear: annualBars,
    sigmaDiffBar,
    sigmaJumpBar,
    nextPrice,
    feeRate,
    fundingRate,
    poolFeeTier,
  })
  const grossCarryBeforeBleed =
    resolvedMode === 'onchain-v3-hedged'
      ? (ledger.poolFeeCarry ?? 0) +
        (ledger.fundingCashflow ?? 0) -
        (ledger.hedgeTakerCost ?? 0) -
        (ledger.gasFriction ?? 0)
      : ledger.netCarryPerBar
  const bleedThreshold =
    resolvedMode === 'onchain-v3-hedged' ? ledger.exactJumpBleed : bands.barVol * bands.barVol * 0.5
  if (grossCarryBeforeBleed <= Math.max(0, bleedThreshold * LP_CARRY_BLEED_MULTIPLIER)) return null
  if (
    resolvedMode === 'onchain-v3-hedged' &&
    ledger?.bleed?.jumpTriggered &&
    sigmaJumpBar > 0 &&
    (ledger.netCarryPerBar ?? 0) <= Math.max(0, bleedThreshold * LP_CARRY_BLEED_MULTIPLIER)
  ) {
    return null
  }

  return {
    kind: 'lp-range',
    signalIndex: index,
    rangeFactor: bands.longRatio,
    ce: Math.min(ce, 16),
    maxSessions: Math.max(10, Math.min(24, Math.ceil(horizonBars * 1.2))),
  }
}

export function openAlphaDeltaHedgedLp(action, row, index, ledgerMode) {
  const startPrice = positive(row?.open) ?? positive(row?.close)
  if (!startPrice || !(action.rangeFactor > 1)) return null
  const lowerPrice = startPrice / action.rangeFactor
  const upperPrice = startPrice * action.rangeFactor
  if (ledgerMode === 'cex-perp-mm') {
    return {
      ledgerMode,
      entryIndex: index,
      entryDate: row.date,
      startPrice,
      lowerPrice,
      upperPrice,
      ce: action.ce,
      entryLpValue: startPrice,
      hedgeToken0: 0,
      capitalBasis: startPrice,
      positionWeight: LP_ALLOCATION_CAP,
      accruedFeeCarryQuote: 0,
      maxSessions: action.maxSessions,
    }
  }
  const entryInv = uniswapV3Inventory({ markPrice: startPrice, lowerPrice, upperPrice, liquidity: 1 })
  if (!entryInv || !(entryInv.value > 0)) return null

  return {
    ledgerMode,
    entryIndex: index,
    entryDate: row.date,
    startPrice,
    lowerPrice,
    upperPrice,
    ce: action.ce,
    entryLpValue: entryInv.value,
    hedgeToken0: entryInv.token0,
    capitalBasis: entryInv.value,
    positionWeight: LP_ALLOCATION_CAP,
    accruedFeeCarryQuote: 0,
    maxSessions: action.maxSessions,
  }
}

export function stepAlphaLpBar(
  lpPos,
  row,
  market,
  { resolvedMode, poolFeeTier, feeRate, fundingRate, annualBars, prevRow = null, prevMarket = null },
) {
  const barSpan = Math.max(row.high - row.low, row.close * 1e-4)
  const overlapLow = Math.max(row.low, lpPos.lowerPrice)
  const overlapHigh = Math.min(row.high, lpPos.upperPrice)
  const inRangeFraction = overlapHigh > overlapLow ? (overlapHigh - overlapLow) / barSpan : 0
  if (inRangeFraction <= 0) return null

  const annualVol = positive(market?.yangZhangAnnualVol) ?? positive(market?.annualVol)
  const jumpAnnualVol = positive(prevMarket?.yangZhangAnnualVol) ?? positive(prevMarket?.annualVol) ?? annualVol
  const expectedSigmaBar = positive(prevMarket?.yangZhangSigmaBar) ?? positive(market?.yangZhangSigmaBar)
  const refPrice = positive(prevRow?.close) ?? positive(row?.open) ?? positive(row?.close)
  const expectedBarRange = expectedSigmaBar && refPrice ? expectedSigmaBar * refPrice : null
  const { nextPrice, sigmaDiffBar, sigmaJumpBar } = computeCausalJumpParams({
    row,
    prevRow,
    sigmaDiffBar: positive(market?.yangZhangSigmaBar),
    annualVol,
    jumpAnnualVol,
    barsPerYear: annualBars,
  })
  const ledger = evaluateDualLedgerCarry({
    ledgerMode: resolvedMode,
    markPrice: row.close,
    deltaLow: lpPos.lowerPrice,
    deltaHigh: lpPos.upperPrice,
    bar: row,
    barRange: expectedBarRange,
    annualVol,
    barsPerYear: annualBars,
    sigmaDiffBar,
    sigmaJumpBar,
    nextPrice,
    feeRate,
    fundingRate,
    poolFeeTier,
  })
  const jumpBleedRate =
    resolvedMode === 'onchain-v3-hedged' && ledger?.bleed?.jumpTriggered && sigmaJumpBar > 0
      ? (ledger.bleed?.jumpBleed ?? 0) / row.close
      : 0
  const carryRate =
    resolvedMode === 'onchain-v3-hedged'
      ? (ledger.poolFeeCarry ?? 0) -
        jumpBleedRate -
        (ledger.hedgeTakerCost ?? 0) -
        (ledger.gasFriction ?? 0) +
        (ledger.fundingCashflow ?? 0)
      : ledger.netCarryPerBar
  lpPos.accruedFeeCarryQuote += lpPos.entryLpValue * carryRate * inRangeFraction
  return ledger
}

export function checkAlphaLpExit(lpPos, row, market, macro, index, ledger = null) {
  const heldSessions = index - lpPos.entryIndex + 1
  if (lpPos.ledgerMode === 'onchain-v3-hedged' && ledger?.bleed?.jumpTriggered) {
    const grossCarryBeforeBleed =
      (ledger.poolFeeCarry ?? 0) +
      (ledger.fundingCashflow ?? 0) -
      (ledger.hedgeTakerCost ?? 0) -
      (ledger.gasFriction ?? 0)
    const bleedFloor = Math.max(0, (ledger.exactJumpBleed ?? 0) * LP_CARRY_BLEED_MULTIPLIER)
    const netFailsBleed = (ledger.sigmaJumpBar ?? 0) > 0 && (ledger.netCarryPerBar ?? 0) <= bleedFloor
    if (grossCarryBeforeBleed <= bleedFloor || netFailsBleed) {
      return {
        exitIndex: index,
        exitDate: row.date,
        exitPrice: row.close,
        reason: '跳跃流血撤池',
        heldSessions,
        triggerBreakout: false,
      }
    }
  }
  if (row.close >= lpPos.upperPrice || (market && row.close > market.costHigh)) {
    const bullBreak = Boolean(macro && market && market.costAnchor >= macro.anchor && macro.slope > 0)
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: row.close,
      reason: bullBreak ? '破上轨切趋势' : '出上界撤池',
      heldSessions,
      triggerBreakout: bullBreak,
    }
  }
  if (row.close <= lpPos.lowerPrice || (market && row.close < market.costLow)) {
    const bearBreak = Boolean(macro && market && market.costAnchor <= macro.anchor && macro.slope < 0)
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: row.close,
      reason: bearBreak ? '破下轨切空头' : '破下轨撤池',
      heldSessions,
      triggerBreakout: bearBreak,
    }
  }
  if (heldSessions >= lpPos.maxSessions) {
    return {
      exitIndex: index,
      exitDate: row.date,
      exitPrice: row.close,
      reason: '收租结算',
      heldSessions,
      triggerBreakout: false,
    }
  }
  return null
}

export function markAlphaLpRaw(lpPos, markPrice, feeRate) {
  if (!positive(markPrice)) return 0
  if (lpPos.ledgerMode === 'cex-perp-mm') {
    return lpPos.accruedFeeCarryQuote / lpPos.capitalBasis - feeRate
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
  return (lpPnl + hedgePnl + lpPos.accruedFeeCarryQuote) / lpPos.capitalBasis - feeRate
}

export function finalizeAlphaLpPosition(lpPos, exit, feeRate) {
  const rawNet = markAlphaLpRaw(lpPos, exit.exitPrice, feeRate)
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
    grossReturn: (rawNet + feeRate) * lpPos.positionWeight,
    netReturn: rawNet * lpPos.positionWeight,
  }
}

export function buildActiveAlphaHybridSnapshot({ mode, lpPos, spotPos, rows, states, feeRate }) {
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
      unrealizedNetReturn: markAlphaLpRaw(lpPos, rows.at(-1)?.close, feeRate) * lpPos.positionWeight,
    }
  }
  if (mode === 'spot-trade' && spotPos) {
    return {
      leg: spotPos.leg,
      legLabel: spotPos.legLabel,
      side: spotPos.side === 'sell' ? 'sell' : 'buy',
      entryDate: spotPos.entryDate,
      entryPrice: spotPos.entryPrice,
      stopPrice: liveHybridTrailingStopAlpha(spotPos, states.at(-1)),
      targetPrice: spotPos.targetPrice,
      unrealizedNetReturn: computeHybridSpotUnrealizedAlpha(spotPos, rows.at(-1)?.close),
    }
  }
  return null
}
