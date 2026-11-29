import { buildInvariantMacroAnchorPath } from '../market-data/intradayMicrostructure.js'
import { CHART_STRATEGY_CATALOG, normalizeChartStrategyId } from './chartStrategyCatalog.js'
import { detectOverextensionFade, detectStructuralRepair, detectVolBreakout } from './chartStrategyDailyDetectors.js'

export { CHART_STRATEGY_CATALOG, normalizeChartStrategyId }

/**
 * Prefix-causal medium-term volume-weighted regime cost path using 3 * halfLifeBars (48).
 * Aligned with turnover-ewma-invariant market state engine.
 */
export function buildMacroCostPath(rows) {
  return buildInvariantMacroAnchorPath(rows).map((pt) => ({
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
  const bullRegime = market.costAnchor >= macro.anchor * (1 - regimeTol) && macro.slope > 0
  const bearRegime = market.costAnchor <= macro.anchor / (1 - regimeTol) && macro.slope < 0
  const ctx = {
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
  }

  if (strategyId === 'structural-repair') return detectStructuralRepair(ctx)
  if (strategyId === 'vol-breakout') return detectVolBreakout(ctx)
  if (strategyId === 'overextension-fade') return detectOverextensionFade(ctx)
  if (strategyId === 'regime-combo') {
    return detectVolBreakout(ctx) ?? detectStructuralRepair(ctx) ?? detectOverextensionFade(ctx)
  }
  return null
}

function resolveSigmaBar(market) {
  const fromVol =
    positive(market.yangZhangAnnualVol ?? market.annualVol) && positive(market.barsPerYear)
      ? (market.yangZhangAnnualVol ?? market.annualVol) / Math.sqrt(market.barsPerYear)
      : null
  return Math.max(positive(market.yangZhangSigmaBar) ?? positive(market.atrPercent) ?? fromVol ?? 0.01, 0.005)
}

function resolveBandHalfWidth(market, sigmaBar) {
  const bandHalf =
    market.costAnchor > 0 && market.costHigh > market.costAnchor
      ? (market.costHigh - market.costAnchor) / market.costAnchor
      : 0
  return Math.max(bandHalf, sigmaBar)
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
