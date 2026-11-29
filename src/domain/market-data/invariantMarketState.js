import { buildMarketModelContext, DELTA_ANCHOR_SOURCES, MARKET_MODEL_VERSION } from './modelVersion.js'
import { resolveAnnualBarsBasis } from './tdpy.js'
import { buildYangZhangVolatilityPath } from './yangZhangVolatility.js'

export const DEFAULT_INVARIANT_HALF_LIFE_BARS = 16
export const DEFAULT_RECENT_HALF_LIFE_BARS = 4

export function buildInvariantMarketStatePath(rows, barsPerYearOrOptions = null, maybeOptions = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return []

  const firstObj = barsPerYearOrOptions && typeof barsPerYearOrOptions === 'object' ? barsPerYearOrOptions : {}
  const secondObj = maybeOptions && typeof maybeOptions === 'object' ? maybeOptions : {}
  const merged = { ...firstObj, ...secondObj }

  const basisFromFirst = resolveAnnualBarsBasis(barsPerYearOrOptions)
  const basisFromMerged = resolveAnnualBarsBasis(merged)
  const annualBars = basisFromFirst.barsPerYear ?? basisFromMerged.barsPerYear

  const halfLifeBars =
    Number.isFinite(merged.halfLifeBars) && merged.halfLifeBars > 0
      ? merged.halfLifeBars
      : DEFAULT_INVARIANT_HALF_LIFE_BARS
  const recentHalfLifeBars =
    Number.isFinite(merged.recentHalfLifeBars) && merged.recentHalfLifeBars > 0
      ? merged.recentHalfLifeBars
      : Math.max(2, Math.sqrt(halfLifeBars))

  const beta = Math.pow(2, -1 / halfLifeBars)
  const betaSq = beta * beta
  const betaRecent = Math.pow(2, -1 / recentHalfLifeBars)
  const recentAtrAlpha = 1 - betaRecent

  let sW = 0
  let sW2 = 0
  let sWP = 0
  let e1 = 0
  let e2 = 0
  let eP = 0

  let rW = 0
  let rWP = 0
  let rE1 = 0
  let rEP = 0

  let atr = 0
  let hadAtr = false
  let lastValidClose = 0
  let hasValidBar = false
  let prevCostAnchor = 0
  let prevCostRecent = 0
  let prevNEff = 1
  let peak = Number(rows[0]?.close) > 0 ? Number(rows[0].close) : 0
  let peakDrawdown = 0

  const nEffSeries = new Float64Array(rows.length)
  const anchorSeries = new Float64Array(rows.length)
  const recentAnchorSeries = new Float64Array(rows.length)
  const atrSeries = new Float64Array(rows.length)
  const drawdownSeries = new Float64Array(rows.length)
  const costWindowSeries = new Int32Array(rows.length)
  const recentWindowSeries = new Int32Array(rows.length)

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]
    const rawClose = Number(row?.close)
    const hasValidClose = Number.isFinite(rawClose) && rawClose > 0
    const close = hasValidClose ? rawClose : 0

    let costAnchor = hasValidBar ? prevCostAnchor : 0
    let nEff = hasValidBar ? prevNEff : 1
    let costRecent = hasValidBar ? prevCostRecent : 0

    if (hasValidClose) {
      const high = Number.isFinite(row?.high) ? row.high : close
      const low = Number.isFinite(row?.low) ? row.low : close
      const typical = (high + low + close) / 3
      const vol = Number.isFinite(row?.volume) && row.volume > 0 ? row.volume : 0

      sW = beta * sW + vol
      sW2 = betaSq * sW2 + vol * vol
      sWP = beta * sWP + vol * typical
      e1 = beta * e1 + 1
      e2 = betaSq * e2 + 1
      eP = beta * eP + typical

      rW = betaRecent * rW + vol
      rWP = betaRecent * rWP + vol * typical
      rE1 = betaRecent * rE1 + 1
      rEP = betaRecent * rEP + typical

      const useVolume = sW > 0 && sW2 > 0
      costAnchor = useVolume ? sWP / sW : e1 > 0 ? eP / e1 : typical
      nEff = useVolume ? (sW * sW) / sW2 : e2 > 0 ? (e1 * e1) / e2 : 1
      costRecent = rW > 0 ? rWP / rW : rE1 > 0 ? rEP / rE1 : typical

      hasValidBar = true
      prevCostAnchor = costAnchor
      prevNEff = nEff
      prevCostRecent = costRecent

      if (i > 0) {
        const prevClose = lastValidClose > 0 ? lastValidClose : close
        const tr = Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose))
        atr = !hadAtr ? tr : (1 - recentAtrAlpha) * atr + recentAtrAlpha * tr
        hadAtr = true
      }
      lastValidClose = close

      peak = Math.max(peak, close)
      peakDrawdown = Math.min(peakDrawdown, peak > 0 ? (close - peak) / peak : 0)
    }

    const costWindow = Math.max(5, Math.round(nEff))
    const recentWindow = Math.max(3, Math.floor(Math.sqrt(costWindow)))

    nEffSeries[i] = nEff
    anchorSeries[i] = costAnchor
    recentAnchorSeries[i] = costRecent
    atrSeries[i] = atr
    drawdownSeries[i] = peakDrawdown
    costWindowSeries[i] = costWindow
    recentWindowSeries[i] = recentWindow
  }

  const yzPath = buildYangZhangVolatilityPath(rows, {
    barsPerYear: annualBars,
    nEffSeries,
    halfLifeBars,
  })

  const firstPrice = Number(rows[0]?.close) > 0 ? Number(rows[0].close) : 0
  const firstDate = rows[0]?.date ?? ''

  return rows.map((row, index) => {
    const close = Number(row?.close) > 0 ? Number(row.close) : 0
    const costAnchor = anchorSeries[index]
    const costRecent = recentAnchorSeries[index]
    const nEff = nEffSeries[index]
    const costWindow = costWindowSeries[index]
    const recentWindow = recentWindowSeries[index]
    const volWindow = Math.max(5, recentWindow)
    const yz = yzPath[index]

    const volEstimate = yz.sigmaBar * Math.sqrt(recentWindow)
    const costBandWidth = Math.max(volEstimate, 0.005)
    const costLow = costAnchor * (1 - costBandWidth)
    const costHigh = costAnchor * (1 + costBandWidth)

    const slopeLag = Math.min(index, recentWindow)
    const prevAnchor = slopeLag > 0 ? anchorSeries[index - slopeLag] : costAnchor
    const costSlopeRecent = prevAnchor > 0 ? (costAnchor - prevAnchor) / prevAnchor : 0

    const momentumFast = momentumAt(rows, index, recentWindow)
    const momentumSlow = momentumAt(rows, index, costWindow)

    const windowSpec = {
      mode: 'turnover-ewma-invariant',
      nEff,
      halfLifeBars,
      cost: costWindow,
      recent: recentWindow,
      vol: volWindow,
      visiblePrefixRows: index + 1,
      futureRowsUsed: false,
    }

    return {
      index,
      date: row.date,
      close,
      modelVersion: MARKET_MODEL_VERSION,
      modelContext: buildMarketModelContext({
        windowSpec,
        deltaAnchorSource: DELTA_ANCHOR_SOURCES.invariantCostAnchor,
        tradingDaysPerYear: annualBars,
        observationDate: row.date,
      }),
      markPrice: close,
      firstPrice,
      annualVol: yz.annualVol,
      yangZhangAnnualVol: yz.annualVol,
      yangZhangSigmaBar: yz.sigmaBar,
      atr: atrSeries[index],
      atrPercent: close > 0 ? atrSeries[index] / close : 0,
      costAnchor,
      costRecent,
      costLow,
      costHigh,
      costBandWidth,
      costDistance: costAnchor > 0 ? (close - costAnchor) / costAnchor : 0,
      nEff,
      halfLifeBars,
      volWindow,
      momentumFast,
      momentumSlow,
      costSlopeRecent,
      momentum5: momentumFast,
      momentum20: momentumSlow,
      costSlope5: costSlopeRecent,
      windowSpec,
      barsPerYear: annualBars,
      tradingDaysPerYear: annualBars,
      maxDrawdown: drawdownSeries[index],
      rows: index + 1,
      asOfDate: row.date,
      range: `${firstDate} ~ ${row.date}`,
    }
  })
}

function momentumAt(rows, index, window) {
  if (index < window) return 0
  const current = Number(rows[index]?.close)
  const previous = Number(rows[index - window]?.close)
  return previous > 0 && Number.isFinite(current) ? (current - previous) / previous : 0
}
