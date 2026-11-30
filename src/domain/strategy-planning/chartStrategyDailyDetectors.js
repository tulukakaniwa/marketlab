import { decomposeAnchoredMeanReversion } from '../formulas/orthogonalMeanReversion.js'
import { deriveFiniteQuantileHorizon } from '../formulas/recoveryHorizonAudit.js'
import { detectVolBreakout } from './chartStrategyBreakoutDetector.js'
import { optimizeConditionalLadderWeights } from './conditionalLadderOptimizer.js'
import { clampStopPrice, deriveSqrtPriceLadderRungs, evaluateFeeBarrier } from './makerLadderExecution.js'

export { detectVolBreakout }

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function resolvePrefixOrthogonalMr(rows, marketStates, index, formulaPoint) {
  const lookbackStart = Math.max(0, index - 96)
  const prices = []
  const anchors = []
  for (let k = lookbackStart; k <= index; k += 1) {
    prices.push(rows[k]?.close)
    anchors.push(marketStates?.[k]?.costAnchor)
  }
  const orth = decomposeAnchoredMeanReversion({ priceSeries: prices, anchorSeries: anchors })
  if (orth.anchorCollapseDetected) return null
  if (orth.valid && orth.rhoPAdj > 0.05 && orth.rhoPAdj < 0.985 && positive(orth.halfLifeBars)) {
    return orth
  }
  const fpMr = formulaPoint?.fieldStates?.formulaHorizonSessions?.context?.meanReversion
  if (
    fpMr?.isMeanReverting === true &&
    fpMr?.arCoefficient > 0.05 &&
    fpMr?.arCoefficient < 0.985 &&
    positive(fpMr?.halfLifeSessions)
  ) {
    return {
      valid: true,
      halfLifeBars: fpMr.halfLifeSessions,
      rhoPAdj: fpMr.arCoefficient,
      kappaPAdj: Math.LN2 / fpMr.halfLifeSessions,
      muA: orth?.muA ?? 0,
    }
  }
  const costWin = Math.max(6, Math.min(20, marketStates?.[index]?.windowSpec?.cost ?? 12))
  return {
    valid: true,
    halfLifeBars: costWin * 0.75,
    rhoPAdj: Math.exp(-Math.LN2 / (costWin * 0.75)),
    kappaPAdj: Math.LN2 / (costWin * 0.75),
    muA: orth?.muA ?? 0,
  }
}

function buildDailyMakerLadder({ side, close, boundPrice, targetPrice, stopPrice, anchorPrice, mr, market, feeRate }) {
  const baseRungs =
    side === 'buy'
      ? deriveSqrtPriceLadderRungs({ signalClose: close, floorPrice: boundPrice, side: 'buy' })
      : deriveSqrtPriceLadderRungs({ signalClose: close, ceilingPrice: boundPrice, side: 'sell' })
  if (!baseRungs.length) return null

  const barsPerYear = positive(market?.barsPerYear) ?? 252
  const sigmaAnnual =
    positive(market?.yangZhangAnnualVol) ??
    positive(market?.annualVol) ??
    (positive(market?.yangZhangSigmaBar) ? market.yangZhangSigmaBar * Math.sqrt(barsPerYear) : 0.35)
  const opt = optimizeConditionalLadderWeights({
    side,
    spotPrice: close,
    rungs: baseRungs,
    targetPrice,
    stopPrice,
    anchorPrice,
    kappaP: positive(mr?.kappaPAdj) ?? Math.LN2 / Math.max(2, mr?.halfLifeBars ?? 8),
    muA: Number.isFinite(mr?.muA) ? mr.muA : 0,
    sigmaAnnual,
    barsPerYear,
    feeRate,
  })
  if (opt.allBlocked) return null

  const rungs = baseRungs.map((r, idx) => ({
    ...r,
    weight: opt.weights[idx],
    fillProb: opt.rungMetrics[idx].fillProb,
    conditionalWinProb: opt.rungMetrics[idx].conditionalWinProb,
    netMarginalExpectation: opt.rungMetrics[idx].netMarginalExpectation,
    blocked: opt.rungMetrics[idx].blocked,
  }))
  const weightedLimitEntry = rungs.reduce((sum, rung) => sum + rung.limitPrice * rung.weight, 0)
  return { rungs, weightedLimitEntry, barsPerYear, sigmaAnnual }
}

export function detectStructuralRepair({
  index,
  row,
  rows,
  market,
  marketStates,
  formulaPoint,
  macro,
  sigmaBar,
  sigmaAnchor,
  bandHalf,
  bullRegime,
  bearRegime,
  feeRate,
}) {
  if (bearRegime || macro.slope < -0.5 * sigmaAnchor) return null
  if (!positive(macro.anchor) || Math.log(macro.anchor / row.close) > Math.max(2.6 * sigmaBar, 1.6 * bandHalf)) {
    return null
  }
  const prevRow = rows[index - 1]
  const prev2Row = index >= 2 ? rows[index - 2] : null
  if (!prevRow || !positive(market.costLow) || !(market.costLow < market.costAnchor)) return null

  const sweepLow = Math.min(row.low, prevRow.low, prev2Row ? prev2Row.low : row.low)
  if (!(sweepLow <= market.costLow * Math.exp(0.15 * sigmaBar))) return null
  if (Math.log(market.costAnchor / row.close) < 0.65 * sigmaBar) return null
  if (market.costSlopeRecent < -1.4 * sigmaBar) return null

  const mr = resolvePrefixOrthogonalMr(rows, marketStates, index, formulaPoint)
  if (!mr || !positive(mr.halfLifeBars)) return null

  const hasRange = positive(row.low) && positive(row.high) && row.high > row.low && positive(row.open)
  const logSpan = hasRange ? Math.log(row.high / row.low) : 0
  if (!(logSpan > 0)) return null
  const lowerWickRatio = Math.log(Math.min(row.open, row.close) / row.low) / logSpan
  const closePosRatio = Math.log(row.close / row.low) / logSpan
  const bullishReclaim = row.close > row.open && row.close > prevRow.close && closePosRatio >= 0.5
  const hammerAbsorb = lowerWickRatio >= 0.38 && closePosRatio >= 0.45
  if (!(bullishReclaim || hammerAbsorb)) return null

  const localFloor = Math.min(row.low, prevRow.low) * Math.exp(-0.35 * sigmaBar)
  const maxAllowedRisk = Math.min(Math.max(2.6 * sigmaBar, 0.018), 0.12)
  if (Math.log(row.close / localFloor) > maxAllowedRisk * 1.25) return null
  const stopPrice = clampStopPrice({
    side: 'buy',
    entryPrice: row.close,
    candidateStop: localFloor,
    maxRiskDistance: maxAllowedRisk,
  })
  if (!stopPrice || !(stopPrice < row.close)) return null

  const targetAnchor =
    bullRegime && positive(market.costHigh) ? Math.sqrt(market.costAnchor * market.costHigh) : market.costAnchor
  const horizonInfo = deriveFiniteQuantileHorizon({
    entryPrice: row.close,
    anchorPrice: targetAnchor,
    recoveryFraction: 0.85,
    halfLifeBars: mr.halfLifeBars,
    side: 'long',
  })
  const targetPrice = Math.max(
    horizonInfo?.eligible ? horizonInfo.targetPrice : targetAnchor,
    targetAnchor,
    row.close * Math.exp(1.85 * sigmaBar),
  )

  const floorPrice = stopPrice * Math.pow(row.close / stopPrice, 0.42)
  const ladder = buildDailyMakerLadder({
    side: 'buy',
    close: row.close,
    boundPrice: floorPrice,
    targetPrice,
    stopPrice,
    anchorPrice: targetAnchor,
    mr,
    market,
    feeRate,
  })
  if (!ladder) return null

  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: ladder.weightedLimitEntry,
    targetPrice,
    stopPrice,
    side: 'buy',
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return null

  const reward = targetPrice - ladder.weightedLimitEntry
  const fallbackSessions = Math.max(6, Math.ceil((market.windowSpec?.cost ?? 12) * 1.25))
  const rawSessions = horizonInfo?.eligible ? horizonInfo.horizonBars : fallbackSessions

  return {
    leg: 'structural-repair',
    legLabel: '低吸修复',
    side: 'buy',
    signalIndex: index,
    signalDate: row.date,
    signalClose: row.close,
    anchorPrice: targetAnchor,
    floorPrice,
    rungs: ladder.rungs,
    stopPrice,
    maxRiskDistance: maxAllowedRisk,
    ratchetTrigger: ladder.weightedLimitEntry + 0.65 * reward,
    ratchetLockFraction: 0.38,
    targetPrice,
    displayTarget: targetPrice,
    trailMode: 'ratchet-profit',
    horizonSessions: Math.max(6, Math.min(24, Math.ceil(rawSessions))),
    halfLifeBars: mr.halfLifeBars,
    kappaP: mr.kappaPAdj,
    muA: mr.muA ?? 0,
    annualVol: ladder.sigmaAnnual,
    barsPerYear: ladder.barsPerYear,
    atr: sigmaBar,
    sigmaYzBar: positive(market.yangZhangSigmaBar) ?? sigmaBar,
  }
}

export function detectOverextensionFade({
  index,
  row,
  rows,
  market,
  marketStates,
  formulaPoint,
  macro,
  sigmaBar,
  sigmaAnchor,
  bandHalf,
  bullRegime,
  bearRegime,
  feeRate,
}) {
  if (bullRegime || macro.slope > 0.5 * sigmaAnchor) return null
  if (!positive(macro.anchor) || Math.log(row.close / macro.anchor) > Math.max(2.6 * sigmaBar, 1.6 * bandHalf)) {
    return null
  }
  const prevRow = rows[index - 1]
  const prev2Row = index >= 2 ? rows[index - 2] : null
  if (!prevRow || !positive(market.costHigh) || !(market.costHigh > market.costAnchor)) return null

  const sweepHigh = Math.max(row.high, prevRow.high, prev2Row ? prev2Row.high : row.high)
  if (!(sweepHigh >= market.costHigh * Math.exp(-0.15 * sigmaBar))) return null
  if (Math.log(row.close / market.costAnchor) < 0.65 * sigmaBar) return null
  if (market.costSlopeRecent > 1.4 * sigmaBar) return null

  const mr = resolvePrefixOrthogonalMr(rows, marketStates, index, formulaPoint)
  if (!mr || !positive(mr.halfLifeBars)) return null

  const hasRange = positive(row.low) && positive(row.high) && row.high > row.low && positive(row.open)
  const logSpan = hasRange ? Math.log(row.high / row.low) : 0
  if (!(logSpan > 0)) return null
  const upperWickRatio = Math.log(row.high / Math.max(row.open, row.close)) / logSpan
  const closeFromTopRatio = Math.log(row.high / row.close) / logSpan
  const bearishReclaim = row.close < row.open && row.close < prevRow.close && closeFromTopRatio >= 0.5
  const starAbsorb = upperWickRatio >= 0.38 && closeFromTopRatio >= 0.45
  if (!(bearishReclaim || starAbsorb)) return null

  const localCeiling = Math.max(row.high, prevRow.high) * Math.exp(0.35 * sigmaBar)
  const maxAllowedRisk = Math.min(Math.max(2.6 * sigmaBar, 0.018), 0.12)
  if (Math.log(localCeiling / row.close) > maxAllowedRisk * 1.25) return null
  const stopPrice = clampStopPrice({
    side: 'sell',
    entryPrice: row.close,
    candidateStop: localCeiling,
    maxRiskDistance: maxAllowedRisk,
  })
  if (!stopPrice || !(stopPrice > row.close)) return null

  const targetAnchor =
    bearRegime && positive(market.costLow) ? Math.sqrt(market.costAnchor * market.costLow) : market.costAnchor
  const horizonInfo = deriveFiniteQuantileHorizon({
    entryPrice: row.close,
    anchorPrice: targetAnchor,
    recoveryFraction: 0.85,
    halfLifeBars: mr.halfLifeBars,
    side: 'short',
  })
  const targetPrice = Math.min(
    horizonInfo?.eligible ? horizonInfo.targetPrice : targetAnchor,
    targetAnchor,
    row.close * Math.exp(-1.85 * sigmaBar),
  )

  const ceilingPrice = stopPrice * Math.pow(row.close / stopPrice, 0.42)
  const ladder = buildDailyMakerLadder({
    side: 'sell',
    close: row.close,
    boundPrice: ceilingPrice,
    targetPrice,
    stopPrice,
    anchorPrice: targetAnchor,
    mr,
    market,
    feeRate,
  })
  if (!ladder) return null

  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: ladder.weightedLimitEntry,
    targetPrice,
    stopPrice,
    side: 'sell',
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return null

  const reward = ladder.weightedLimitEntry - targetPrice
  const fallbackSessions = Math.max(6, Math.ceil((market.windowSpec?.cost ?? 12) * 1.25))
  const rawSessions = horizonInfo?.eligible ? horizonInfo.horizonBars : fallbackSessions

  return {
    leg: 'overextension-fade',
    legLabel: '溢价高抛',
    side: 'sell',
    signalIndex: index,
    signalDate: row.date,
    signalClose: row.close,
    anchorPrice: targetAnchor,
    ceilingPrice,
    rungs: ladder.rungs,
    stopPrice,
    maxRiskDistance: maxAllowedRisk,
    ratchetTrigger: ladder.weightedLimitEntry - 0.65 * reward,
    ratchetLockFraction: 0.38,
    targetPrice,
    displayTarget: targetPrice,
    trailMode: 'ratchet-profit',
    horizonSessions: Math.max(6, Math.min(24, Math.ceil(rawSessions))),
    halfLifeBars: mr.halfLifeBars,
    kappaP: mr.kappaPAdj,
    muA: mr.muA ?? 0,
    annualVol: ladder.sigmaAnnual,
    barsPerYear: ladder.barsPerYear,
    atr: sigmaBar,
    sigmaYzBar: positive(market.yangZhangSigmaBar) ?? sigmaBar,
  }
}
