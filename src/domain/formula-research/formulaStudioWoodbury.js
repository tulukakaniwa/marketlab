import { solveTailAwareWoodburyPrecision } from '../formulas/tailWoodburyPrecision.js'
import { buildYangZhangVolatilityPath } from '../market-data/yangZhangVolatility.js'
import { buildAlignedCausalReturnMatrix } from '../strategy-planning/portfolioRotationPresets.js'

/**
 * Strictly causal O(M * k^2) tail-aware Woodbury precision & downside beta
 * decomposition aligned up to rows[cursor].date across the available asset universe.
 */
export function buildFormulaStudioWoodbury({
  universe = null,
  rows = null,
  activeSymbol = null,
  cursor = null,
  lookback = 60,
  maxRank = 2,
  tailThresholdSigma = 1.0,
} = {}) {
  if (!Array.isArray(universe) || universe.length < 2 || !Array.isArray(rows) || rows.length < 5) {
    return emptyWoodbury('insufficient-universe', Array.isArray(universe) ? universe.length : 0)
  }

  const endIdx = Math.max(0, Math.min(rows.length - 1, Number.isInteger(cursor) ? cursor : rows.length - 1))
  const cutoffDate = rows[endIdx]?.date
  if (!cutoffDate) return emptyWoodbury('insufficient-universe', universe.length)

  const prepared = []
  for (const item of universe) {
    if (!item?.symbol || !Array.isArray(item.rows) || item.rows.length < 5) continue
    const cappedRows = item.rows.filter((r) => r?.date && r.date <= cutoffDate)
    if (cappedRows.length < 5) continue
    const indexByDate = new Map()
    for (let i = 0; i < cappedRows.length; i += 1) {
      indexByDate.set(cappedRows[i].date, i)
    }
    prepared.push({ symbol: item.symbol, rows: cappedRows, indexByDate })
  }
  if (prepared.length < 2) return emptyWoodbury('insufficient-universe', prepared.length)

  const dateSet = new Set()
  for (const asset of prepared) {
    for (const r of asset.rows) {
      if (r.date <= cutoffDate) dateSet.add(r.date)
    }
  }
  const allDates = [...dateSet].sort()
  if (allDates.length < 6) return emptyWoodbury('insufficient-universe', prepared.length)

  const matrix = buildAlignedCausalReturnMatrix(prepared, allDates)
  const leaderIdx = prepared.findIndex((a) => a.symbol === 'BTCUSDT')
  const refAsset = prepared[leaderIdx >= 0 ? leaderIdx : 0]
  const yzPath = buildYangZhangVolatilityPath(refAsset.rows)
  const sigmaYzMarket = allDates.map((d) => {
    const idx = refAsset.indexByDate.get(d)
    return idx !== undefined && yzPath[idx] ? yzPath[idx].sigmaBar : null
  })
  const marketReturns = leaderIdx >= 0 ? matrix[leaderIdx].returns : null

  const model = solveTailAwareWoodburyPrecision({
    returnsMatrix: matrix,
    marketReturns,
    sigmaYzMarket,
    tailThresholdSigma,
    endIndex: allDates.length - 1,
    lookback,
    maxRank,
    minSamples: 5,
    leaderIndex: leaderIdx >= 0 ? leaderIdx : null,
  })
  if (!model || model.status !== 'ready') {
    return emptyWoodbury('insufficient-universe', prepared.length)
  }

  const eqWeights = new Array(model.assetCount).fill(1 / model.assetCount)
  const decomp = model.operator.decomposeVariance(eqWeights)
  const portfolioVol = decomp?.portfolioVol ?? null
  let weightedAssetVol = 0
  for (let i = 0; i < model.assetCount; i += 1) {
    weightedAssetVol += Math.abs(eqWeights[i]) * Math.sqrt(Math.max(0, decomp.assetTotalVars[i]))
  }
  const effectiveDiversificationRatio = portfolioVol > 1e-12 ? weightedAssetVol / portfolioVol : 1
  const activeBreakdown = activeSymbol
    ? (model.assetBreakdown.find((b) => b.symbol === activeSymbol) ?? null)
    : (model.assetBreakdown[0] ?? null)

  return {
    status: 'ready',
    assetCount: model.assetCount,
    sampleCount: model.sampleCount,
    rank: model.rank,
    factorNames: model.factorNames,
    factorVarianceShare: model.factorVarianceShare,
    idiosyncraticVarianceShare: model.idiosyncraticVarianceShare,
    portfolioBarVol: portfolioVol,
    effectiveDiversificationRatio,
    activeAssetBreakdown: activeBreakdown,
    topAssets: model.assetBreakdown.slice(0, 6),
    tailBetaMap: model.tailBetaMap ?? {},
    crashFrameCount: model.crashFrameCount ?? 0,
    tailFactorVarianceShare: model.tailFactorVarianceShare ?? 0,
    penaltyAppliedSymbols: model.penaltyAppliedSymbols ?? [],
    tailWeight: model.tailWeight ?? 0,
  }
}

function emptyWoodbury(status, assetCount) {
  return {
    status,
    assetCount,
    sampleCount: 0,
    rank: 0,
    factorNames: [],
    factorVarianceShare: null,
    idiosyncraticVarianceShare: null,
    portfolioBarVol: null,
    effectiveDiversificationRatio: null,
    activeAssetBreakdown: null,
    topAssets: [],
    tailBetaMap: {},
    crashFrameCount: 0,
    tailFactorVarianceShare: null,
    penaltyAppliedSymbols: [],
    tailWeight: 0,
  }
}
