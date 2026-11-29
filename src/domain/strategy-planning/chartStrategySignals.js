import { deriveDrawdownFeatures, deriveRunupFeatures } from '../formulas/core.js'
import { deriveFiniteQuantileHorizon } from '../formulas/recoveryHorizonAudit.js'
import { buildFractalMacroAnchorPath } from '../market-data/intradayMicrostructure.js'
import { CHART_STRATEGY_CATALOG, normalizeChartStrategyId } from './chartStrategyCatalog.js'
import { clampStopPrice, evaluateFeeBarrier } from './makerLadderExecution.js'

export { CHART_STRATEGY_CATALOG, normalizeChartStrategyId }

/**
 * Prefix-causal medium-term volume-weighted regime cost path using 3 * w_cost.
 * Delegates directly to O(N) block-segmented Neumaier fractal anchor builder.
 */
export function buildMacroCostPath(rows) {
  return buildFractalMacroAnchorPath(rows).map((pt) => ({
    anchor: pt.macroAnchor,
    slope: pt.macroSlope,
    windowRows: pt.wMacro,
  }))
}

export function detectStrategySignalAt({
  strategyId,
  index,
  rows,
  marketStates,
  formulaPath,
  macroPath,
  feeRate = 0.001,
}) {
  const market = marketStates?.[index]
  const row = rows?.[index]
  const macro = macroPath?.[index]
  if (!market || !row || !macro || !positive(row.close) || !positive(market.costAnchor)) return null
  const minWarmup = Math.max(15, market.windowSpec?.cost ?? 12)
  if (index < minWarmup) return null

  const sigmaBar = resolveSigmaBar(market)
  const bandHalf = resolveBandHalfWidth(market, sigmaBar)
  const wCost = Math.max(4, Math.round((macro.windowRows || 15) / 3))
  const sigmaAnchor = sigmaBar / Math.sqrt(wCost)
  const formulaPoint = formulaPath?.[index] ?? null
  const regimeTol = Math.min(0.5 * sigmaBar, 0.01)
  const bullRegime = market.costAnchor >= macro.anchor * (1 - regimeTol) && macro.slope >= 0
  const bearRegime = market.costAnchor < macro.anchor * (1 - regimeTol) && macro.slope < 0

  if (strategyId === 'structural-repair') {
    return detectStructuralRepair({
      index,
      row,
      rows,
      market,
      formulaPoint,
      macro,
      sigmaBar,
      sigmaAnchor,
      bandHalf,
      bullRegime,
      bearRegime,
      feeRate,
    })
  }
  if (strategyId === 'vol-breakout') {
    return detectVolBreakout({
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
      feeRate,
    })
  }
  if (strategyId === 'overextension-fade') {
    return detectOverextensionFade({
      index,
      row,
      rows,
      market,
      formulaPoint,
      macro,
      sigmaBar,
      sigmaAnchor,
      bearRegime,
      feeRate,
    })
  }
  if (strategyId === 'regime-combo') {
    return (
      detectVolBreakout({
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
        feeRate,
      }) ??
      detectStructuralRepair({
        index,
        row,
        rows,
        market,
        formulaPoint,
        macro,
        sigmaBar,
        sigmaAnchor,
        bandHalf,
        bullRegime,
        bearRegime,
        feeRate,
      }) ??
      detectOverextensionFade({
        index,
        row,
        rows,
        market,
        formulaPoint,
        macro,
        sigmaBar,
        sigmaAnchor,
        bearRegime,
        feeRate,
      })
    )
  }
  return null
}

function detectStructuralRepair({
  index,
  row,
  rows,
  market,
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

  const horizonCtx = formulaPoint?.fieldStates?.formulaHorizonSessions?.context
  const mr = horizonCtx?.meanReversion
  const hasMonotonicAr =
    positive(formulaPoint?.formulaHorizonSessions) !== null ||
    (mr?.isMeanReverting === true && mr?.arCoefficient > 0.15 && mr?.arCoefficient < 0.98)
  if (!hasMonotonicAr) return null

  const swingLookback = Math.max(8, (market.windowSpec?.cost ?? 12) * 2)
  const dd = deriveDrawdownFeatures({ rows, index, lookback: swingLookback })
  if (dd?.status !== 'ok') return null

  const bullishReversal =
    row.close > prevRow.close && row.close > row.open && row.close >= row.low + 0.55 * (row.high - row.low)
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

  // Theorem 1 finite recovery quantile (0 < q < 1, never asymptotic q = 1)
  const recoveryBlend = bullRegime ? 0.72 : 0.55
  const horizonInfo = positive(mr?.halfLifeSessions)
    ? deriveFiniteQuantileHorizon({
        entryPrice: row.close,
        anchorPrice: market.costAnchor,
        recoveryFraction: recoveryBlend,
        halfLifeBars: mr.halfLifeSessions,
        side: 'long',
      })
    : null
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
  const rawSessions =
    positive(formulaPoint?.formulaHorizonSessions) ??
    (horizonInfo?.eligible ? horizonInfo.horizonBars : Math.sqrt(index + 1) * 1.2)
  const horizonSessions = Math.max(5, Math.ceil(rawSessions))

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
    horizonSessions,
    atr: sigmaBar,
  }
}

function detectVolBreakout({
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
  feeRate,
}) {
  if (!(bullRegime && macro.slope > 0 && row.close > macro.anchor)) return null
  const prevRow = rows[index - 1]
  const prevMarket = marketStates[index - 1]
  if (!prevRow || !prevMarket || !positive(market.costHigh) || !positive(prevMarket.costHigh)) return null

  const anchorConvergence = Math.abs(market.costAnchor - macro.anchor) / macro.anchor
  if (anchorConvergence > Math.max(4.5 * sigmaBar, 2.5 * bandHalf)) return null

  const costWin = Math.max(8, market.windowSpec?.cost ?? 14)
  const widths = []
  for (let k = Math.max(1, index - costWin); k < index; k += 1) {
    const st = marketStates[k]
    if (st && st.costHigh > st.costLow && st.costAnchor > 0) {
      widths.push((st.costHigh - st.costLow) / st.costAnchor)
    }
  }
  const prevWidth =
    prevMarket.costAnchor > 0 ? (prevMarket.costHigh - prevMarket.costLow) / prevMarket.costAnchor : null
  const medWidth = median(widths)
  if (prevWidth !== null && medWidth !== null && prevWidth > medWidth * 1.25) return null

  const freshBreakout =
    prevRow.close <= prevMarket.costHigh &&
    row.close > market.costHigh &&
    row.close > row.open &&
    row.close >= row.low + 0.55 * (row.high - row.low)
  if (!freshBreakout) return null
  if (!(market.costSlopeRecent >= 0 && market.momentumSlow > 0)) return null
  if ((row.close - market.costHigh) / market.costHigh > 2.2 * sigmaBar) return null

  const rawStop = Math.min(row.low, market.costLow) * (1 - 0.15 * sigmaBar)
  const maxAllowedRisk = Math.min(Math.max(2.8 * sigmaBar, 0.02), 0.12)
  if (rawStop >= row.close * (1 - 0.5 * sigmaBar) || (row.close - rawStop) / row.close > maxAllowedRisk * 1.25)
    return null
  const stopPrice = clampStopPrice({
    side: 'buy',
    entryPrice: row.close,
    candidateStop: rawStop,
    maxRiskDistance: maxAllowedRisk,
  })
  const risk = row.close - stopPrice
  if (!(risk > 0)) return null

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
  if (!barrier.passed) return null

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
    horizonSessions: Math.max(12, Math.ceil(Math.sqrt(index + 1) * 1.8)),
    atr: sigmaBar,
  }
}

function detectOverextensionFade({
  index,
  row,
  rows,
  market,
  formulaPoint,
  macro,
  sigmaBar,
  sigmaAnchor,
  bearRegime,
  feeRate,
}) {
  const prevRow = rows[index - 1]
  if (!prevRow || !(row.close > market.costHigh && market.costHigh > market.costAnchor)) return null

  const stretchOverMacro = (row.close - macro.anchor) / macro.anchor
  const confirmedBearRally = bearRegime && macro.slope < -1.5 * sigmaAnchor
  const extremeClimax = stretchOverMacro >= 8.0 * sigmaBar && market.momentumFast < 0
  if (!(confirmedBearRally || extremeClimax)) return null

  const swingLookback = Math.max(8, (market.windowSpec?.cost ?? 12) * 2)
  const runup = deriveRunupFeatures({ rows, index, lookback: swingLookback })
  if (runup?.status !== 'ok') return null

  const bearishRejection =
    row.close < prevRow.close && row.close < row.open && row.high - row.close >= 0.55 * (row.high - row.low)
  const momentumStalled = market.momentumFast < market.momentumSlow || runup.runupSpeedFast <= 0
  if (!(bearishRejection && momentumStalled && runup.pullbackRepair >= 0.1)) return null

  const localCeiling = Math.max(row.high, prevRow.high) * (1 + 0.35 * sigmaBar)
  const maxAllowedRisk = Math.min(Math.max(2.2 * sigmaBar, 0.015), 0.12)
  if ((localCeiling - row.close) / row.close > maxAllowedRisk * 1.2) return null
  const stopPrice = clampStopPrice({
    side: 'sell',
    entryPrice: row.close,
    candidateStop: localCeiling,
    maxRiskDistance: maxAllowedRisk,
  })

  const targetBlend = confirmedBearRally ? 0.72 : 0.55
  const targetPrice = market.costHigh - targetBlend * (market.costHigh - market.costAnchor)
  const barrier = evaluateFeeBarrier({
    expectedEntryPrice: row.close,
    targetPrice,
    stopPrice,
    side: 'sell',
    roundtripFeeRate: feeRate,
  })
  if (!barrier.passed) return null

  const reward = row.close - targetPrice
  const rawSessions = positive(formulaPoint?.formulaHorizonSessions) ?? Math.sqrt(index + 1)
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
    horizonSessions: Math.max(4, Math.ceil(rawSessions)),
    atr: sigmaBar,
  }
}

function resolveSigmaBar(market) {
  const fromVol =
    positive(market.annualVol) && positive(market.barsPerYear) ? market.annualVol / Math.sqrt(market.barsPerYear) : null
  return Math.max(positive(market.atrPercent) ?? fromVol ?? 0.01, 0.005)
}

function resolveBandHalfWidth(market, sigmaBar) {
  const bandHalf =
    market.costAnchor > 0 && market.costHigh > market.costAnchor
      ? (market.costHigh - market.costAnchor) / market.costAnchor
      : 0
  return Math.max(bandHalf, sigmaBar)
}

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
