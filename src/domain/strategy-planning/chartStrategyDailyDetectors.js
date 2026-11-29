import { deriveDrawdownFeatures, deriveRunupFeatures } from '../formulas/core.js'
import { decomposeAnchoredMeanReversion } from '../formulas/orthogonalMeanReversion.js'
import { deriveFiniteQuantileHorizon } from '../formulas/recoveryHorizonAudit.js'
import { clampStopPrice, evaluateFeeBarrier } from './makerLadderExecution.js'

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function resolvePrefixOrthogonalMr(rows, marketStates, index, formulaPoint) {
  const lookbackStart = Math.max(0, index - 120)
  const prices = []
  const anchors = []
  for (let k = lookbackStart; k <= index; k += 1) {
    prices.push(rows[k]?.close)
    anchors.push(marketStates?.[k]?.costAnchor)
  }
  const orth = decomposeAnchoredMeanReversion({ priceSeries: prices, anchorSeries: anchors })
  if (orth.valid) return orth
  if (orth.anchorCollapseDetected || orth.regime === 'oscillating') return null
  const fpMr = formulaPoint?.fieldStates?.formulaHorizonSessions?.context?.meanReversion
  if (
    fpMr?.isMeanReverting === true &&
    fpMr?.arCoefficient > 0.15 &&
    fpMr?.arCoefficient < 0.92 &&
    positive(fpMr?.halfLifeSessions)
  ) {
    return {
      valid: true,
      halfLifeBars: fpMr.halfLifeSessions,
      rhoPAdj: fpMr.arCoefficient,
      kappaPAdj: Math.LN2 / fpMr.halfLifeSessions,
    }
  }
  return null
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
  if (macro.slope < -1.5 * sigmaAnchor || row.close < macro.anchor * (1 - Math.max(2.5 * sigmaBar, 1.5 * bandHalf))) {
    return null
  }
  const prevRow = rows[index - 1]
  if (!prevRow || !(market.costLow < market.costAnchor)) return null

  const touchedBelowCostLow = Math.min(row.low, prevRow.low) < market.costLow
  const inDiscountZone = row.close <= market.costLow * (1 + 0.35 * sigmaBar)
  if (!(touchedBelowCostLow && inDiscountZone)) return null

  const minDiscount = (bearRegime ? 1.5 : 1.0) * sigmaBar
  if ((market.costAnchor - row.close) / row.close < minDiscount) return null
  if (market.costSlopeRecent < -(bearRegime ? 1.1 : 1.6) * sigmaBar) return null

  const mr = resolvePrefixOrthogonalMr(rows, marketStates, index, formulaPoint)
  if (!mr || !(mr.rhoPAdj > 0.15 && mr.rhoPAdj < 0.98) || !positive(mr.halfLifeBars)) return null

  const swingLookback = Math.max(8, Math.min(48, (market.windowSpec?.cost ?? 12) * 2))
  const dd = deriveDrawdownFeatures({ rows, index, lookback: swingLookback })
  if (dd?.status !== 'ok') return null

  const range = Math.max(row.high - row.low, 0)
  const bullishReversal = row.close > prevRow.close && row.close > row.open && row.close >= row.low + 0.55 * range
  const minRepair = bearRegime ? 0.14 : 0.09
  if (!(bullishReversal && dd.drawdownRepair >= minRepair && dd.drawdownSpeedFast >= -0.02)) return null

  const localFloor = Math.min(row.low, prevRow.low) * (1 - 0.35 * sigmaBar)
  const maxAllowedRisk = Math.min(Math.max(2.2 * sigmaBar, 0.015), 0.12)
  if ((row.close - localFloor) / row.close > maxAllowedRisk * 1.2) return null
  const stopPrice = clampStopPrice({
    side: 'buy',
    entryPrice: row.close,
    candidateStop: localFloor,
    maxRiskDistance: maxAllowedRisk,
  })
  if (!stopPrice || !(stopPrice < row.close)) return null

  const recoveryBlend = bullRegime ? 0.72 : 0.55
  const horizonInfo = deriveFiniteQuantileHorizon({
    entryPrice: row.close,
    anchorPrice: market.costAnchor,
    recoveryFraction: recoveryBlend,
    halfLifeBars: mr.halfLifeBars,
    side: 'long',
  })
  const structuralTarget = market.costLow + recoveryBlend * (market.costAnchor - market.costLow)
  const targetPrice = Math.max(
    horizonInfo?.eligible ? horizonInfo.targetPrice : structuralTarget,
    structuralTarget,
    row.close * (1 + 1.75 * sigmaBar),
  )

  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: row.close,
    targetPrice,
    stopPrice,
    side: 'buy',
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return null

  const reward = targetPrice - row.close
  const fallbackSessions = Math.max(6, Math.ceil((market.windowSpec?.cost ?? 12) * 1.2))
  const rawSessions =
    positive(formulaPoint?.formulaHorizonSessions) ??
    (horizonInfo?.eligible ? horizonInfo.horizonBars : fallbackSessions)

  return {
    leg: 'structural-repair',
    legLabel: '低吸修复',
    side: 'buy',
    signalIndex: index,
    signalDate: row.date,
    signalClose: row.close,
    stopPrice,
    maxRiskDistance: maxAllowedRisk,
    ratchetTrigger: row.close + 0.68 * reward,
    ratchetLockFraction: 0.38,
    targetPrice,
    displayTarget: targetPrice,
    trailMode: 'ratchet-profit',
    horizonSessions: Math.max(5, Math.ceil(rawSessions)),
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
  if (macro.slope > 1.5 * sigmaAnchor || row.close > macro.anchor * (1 + Math.max(2.5 * sigmaBar, 1.5 * bandHalf))) {
    return null
  }
  const prevRow = rows[index - 1]
  if (!prevRow || !(market.costHigh > market.costAnchor)) return null

  const touchedAboveCostHigh = Math.max(row.high, prevRow.high) > market.costHigh
  const inPremiumZone = row.close >= market.costHigh * (1 - 0.35 * sigmaBar)
  if (!(touchedAboveCostHigh && inPremiumZone)) return null

  const minPremium = (bullRegime ? 1.5 : 1.0) * sigmaBar
  if ((row.close - market.costAnchor) / row.close < minPremium) return null
  if (market.costSlopeRecent > (bullRegime ? 1.1 : 1.6) * sigmaBar) return null

  const mr = resolvePrefixOrthogonalMr(rows, marketStates, index, formulaPoint)
  if (!mr || !(mr.rhoPAdj > 0.15 && mr.rhoPAdj < 0.98) || !positive(mr.halfLifeBars)) return null

  const swingLookback = Math.max(8, Math.min(48, (market.windowSpec?.cost ?? 12) * 2))
  const runup = deriveRunupFeatures({ rows, index, lookback: swingLookback })
  if (runup?.status !== 'ok') return null

  const range = Math.max(row.high - row.low, 0)
  const bearishRejection = row.close < prevRow.close && row.close < row.open && row.close <= row.high - 0.55 * range
  const minRepair = bullRegime ? 0.14 : 0.09
  if (!(bearishRejection && runup.pullbackRepair >= minRepair && runup.runupSpeedFast <= 0.02)) return null

  const localCeiling = Math.max(row.high, prevRow.high) * (1 + 0.35 * sigmaBar)
  const maxAllowedRisk = Math.min(Math.max(2.2 * sigmaBar, 0.015), 0.12)
  if ((localCeiling - row.close) / row.close > maxAllowedRisk * 1.2) return null
  const stopPrice = clampStopPrice({
    side: 'sell',
    entryPrice: row.close,
    candidateStop: localCeiling,
    maxRiskDistance: maxAllowedRisk,
  })
  if (!stopPrice || !(stopPrice > row.close)) return null

  const recoveryBlend = bearRegime ? 0.72 : 0.55
  const horizonInfo = deriveFiniteQuantileHorizon({
    entryPrice: row.close,
    anchorPrice: market.costAnchor,
    recoveryFraction: recoveryBlend,
    halfLifeBars: mr.halfLifeBars,
    side: 'short',
  })
  const structuralTarget = market.costHigh - recoveryBlend * (market.costHigh - market.costAnchor)
  const targetPrice = Math.min(
    horizonInfo?.eligible ? horizonInfo.targetPrice : structuralTarget,
    structuralTarget,
    row.close * Math.max(0.01, 1 - 1.75 * sigmaBar),
  )

  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: row.close,
    targetPrice,
    stopPrice,
    side: 'sell',
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return null

  const reward = row.close - targetPrice
  const fallbackSessions = Math.max(6, Math.ceil((market.windowSpec?.cost ?? 12) * 1.2))
  const rawSessions =
    positive(formulaPoint?.formulaHorizonSessions) ??
    (horizonInfo?.eligible ? horizonInfo.horizonBars : fallbackSessions)

  return {
    leg: 'overextension-fade',
    legLabel: '溢价高抛',
    side: 'sell',
    signalIndex: index,
    signalDate: row.date,
    signalClose: row.close,
    stopPrice,
    maxRiskDistance: maxAllowedRisk,
    ratchetTrigger: row.close - 0.68 * reward,
    ratchetLockFraction: 0.38,
    targetPrice,
    displayTarget: targetPrice,
    trailMode: 'ratchet-profit',
    horizonSessions: Math.max(5, Math.ceil(rawSessions)),
    atr: sigmaBar,
    sigmaYzBar: positive(market.yangZhangSigmaBar) ?? sigmaBar,
  }
}

export function detectVolBreakout({
  index,
  row,
  rows,
  market,
  marketStates,
  formulaPoint,
  macro,
  sigmaBar,
  bandHalf,
  bullRegime,
  bearRegime,
  feeRate,
}) {
  const prevRow = rows[index - 1]
  const prevMarket = marketStates[index - 1]
  if (
    !prevRow ||
    !prevMarket ||
    !positive(market.costHigh) ||
    !positive(market.costLow) ||
    !positive(prevMarket.costHigh) ||
    !positive(prevMarket.costLow)
  ) {
    return null
  }
  const anchorConvergence = Math.abs(market.costAnchor - macro.anchor) / macro.anchor
  if (anchorConvergence > Math.max(4.5 * sigmaBar, 2.5 * bandHalf)) return null

  const costWin = Math.max(8, market.windowSpec?.cost ?? 14)
  const widths = []
  for (let k = Math.max(1, index - costWin); k < index; k += 1) {
    const st = marketStates[k]
    if (st && st.costHigh > st.costLow && st.costAnchor > 0) widths.push((st.costHigh - st.costLow) / st.costAnchor)
  }
  const prevWidth =
    prevMarket.costAnchor > 0 ? (prevMarket.costHigh - prevMarket.costLow) / prevMarket.costAnchor : null
  const medWidth = median(widths)
  if (prevWidth !== null && medWidth !== null && prevWidth > medWidth * 1.25) return null

  const range = Math.max(row.high - row.low, 0)
  const maxAllowedRisk = Math.min(Math.max(2.8 * sigmaBar, 0.02), 0.12)
  const horizonSessions = Math.max(12, Math.ceil(costWin * 1.8))

  // Upward squeeze breakout
  if (
    bullRegime &&
    macro.slope > 0 &&
    row.close > macro.anchor &&
    prevRow.close <= prevMarket.costHigh &&
    row.close > market.costHigh &&
    row.close > row.open &&
    row.close >= row.low + 0.55 * range &&
    market.costSlopeRecent >= 0 &&
    market.momentumSlow > 0 &&
    (row.close - market.costHigh) / market.costHigh <= 2.2 * sigmaBar
  ) {
    const rawStop = Math.min(row.low, market.costAnchor) * (1 - 0.35 * sigmaBar)
    if (rawStop < row.close * (1 - 0.5 * sigmaBar) && (row.close - rawStop) / row.close <= maxAllowedRisk * 1.25) {
      const stopPrice = clampStopPrice({
        side: 'buy',
        entryPrice: row.close,
        candidateStop: rawStop,
        maxRiskDistance: maxAllowedRisk,
      })
      const risk = row.close - stopPrice
      const displayTarget = positive(formulaPoint?.deltaUpper)
        ? Math.max(formulaPoint.deltaUpper, row.close + 2.0 * risk)
        : row.close + 2.5 * risk
      const barrier = evaluateFeeBarrier({
        expectedEntryPrice: row.close,
        targetPrice: displayTarget,
        stopPrice,
        side: 'buy',
        roundtripFeeRate: feeRate,
      })
      if (risk > 0 && barrier.passed) {
        return {
          leg: 'vol-breakout',
          legLabel: '压缩突破',
          side: 'buy',
          signalIndex: index,
          signalDate: row.date,
          signalClose: row.close,
          stopPrice,
          maxRiskDistance: maxAllowedRisk,
          ratchetTrigger: row.close + 2.5 * risk,
          ratchetLockFraction: 0.15,
          targetPrice: null,
          displayTarget,
          trailMode: 'uncapped-cost-low-close',
          horizonSessions,
          atr: sigmaBar,
          sigmaYzBar: positive(market.yangZhangSigmaBar) ?? sigmaBar,
        }
      }
    }
  }

  // Downward squeeze breakdown (exact mirror symmetry)
  if (
    bearRegime &&
    macro.slope < 0 &&
    row.close < macro.anchor &&
    prevRow.close >= prevMarket.costLow &&
    row.close < market.costLow &&
    row.close < row.open &&
    row.close <= row.high - 0.55 * range &&
    market.costSlopeRecent <= 0 &&
    market.momentumSlow < 0 &&
    (market.costLow - row.close) / market.costLow <= 2.2 * sigmaBar
  ) {
    const rawStop = Math.max(row.high, market.costAnchor) * (1 + 0.35 * sigmaBar)
    if (rawStop > row.close * (1 + 0.5 * sigmaBar) && (rawStop - row.close) / row.close <= maxAllowedRisk * 1.25) {
      const stopPrice = clampStopPrice({
        side: 'sell',
        entryPrice: row.close,
        candidateStop: rawStop,
        maxRiskDistance: maxAllowedRisk,
      })
      const risk = stopPrice - row.close
      const floorTarget = Math.max(row.close * 0.01, row.close - 2.5 * risk)
      const displayTarget = positive(formulaPoint?.deltaLower)
        ? Math.min(formulaPoint.deltaLower, Math.max(row.close * 0.01, row.close - 2.0 * risk))
        : floorTarget
      const barrier = evaluateFeeBarrier({
        expectedEntryPrice: row.close,
        targetPrice: displayTarget,
        stopPrice,
        side: 'sell',
        roundtripFeeRate: feeRate,
      })
      if (risk > 0 && barrier.passed) {
        return {
          leg: 'vol-breakout',
          legLabel: '压缩破位',
          side: 'sell',
          signalIndex: index,
          signalDate: row.date,
          signalClose: row.close,
          stopPrice,
          maxRiskDistance: maxAllowedRisk,
          ratchetTrigger: Math.max(row.close * 0.01, row.close - 2.5 * risk),
          ratchetLockFraction: 0.15,
          targetPrice: null,
          displayTarget,
          trailMode: 'uncapped-cost-high-close',
          horizonSessions,
          atr: sigmaBar,
          sigmaYzBar: positive(market.yangZhangSigmaBar) ?? sigmaBar,
        }
      }
    }
  }

  return null
}
