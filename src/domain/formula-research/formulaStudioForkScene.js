import { meanReversionHalfLife } from '../formulas/core.js'
import {
  concentratedLpCurvature,
  concentratedLpDerivative,
  concentratedLpValue,
} from '../formulas/exactConvexityBleed.js'
import { getExponentialDeltaBands } from '../formulas/exponentialDeltaBands.js'
import { decomposeAnchoredMeanReversion } from '../formulas/orthogonalMeanReversion.js'
import { getDeltaBands } from '../formulas/options.js'
import { buildMarketStatePath } from '../market-data/cost.js'
import { deriveSqrtPriceLadderRungs } from '../strategy-planning/makerLadderRules.js'

const HORIZON_STEPS = 13
const PRICE_STEPS = 25
const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)

/**
 * Scene 2 ('v1-vs-v2-fork'): genuine side-by-side 3D comparison on real prefix K-lines:
 *  1) v1 adaptive-prefix sqrt(t+1) anchor & naive AR(1) vs v2 turnover-ewma-invariant & orthogonal kappa_P;
 *  2) v1 Pade (1+w)^2/(1-w)^2 blowup (w >= 1 -> null) vs v2 singularity-free e^{4w}z;
 *  3) v1 static [0.25, 0.35, 0.40] ladder vs v2 conditional optimal weights w*.
 */
export function buildForkSurface({
  frame,
  rows = null,
  activeBarIndex = 0,
  annualBars,
  effectiveIv,
  effectiveSlope,
  effectiveHorizon,
  safeArb = 0,
  surfacePolarity = 1,
  side = 'buy',
  sqrtLinearization,
} = {}) {
  const deltaBand = getExponentialDeltaBands({
    entryPrice: frame.anchorPrice,
    horizonBars: effectiveHorizon,
    iv: effectiveIv,
    deltaSlope: effectiveSlope,
    barsPerYear: annualBars,
    feeRate: safeArb,
  })
  if (!deltaBand) return null

  const prefixRows =
    Array.isArray(rows) && rows.length >= 5
      ? rows.slice(0, Math.max(5, Math.min(rows.length, activeBarIndex + 1)))
      : null

  const v1States = prefixRows ? buildMarketStatePath(prefixRows, annualBars, { mode: 'adaptive-prefix' }) : []
  const v1Latest = v1States.at(-1) ?? null
  const v1Anchor = pos(v1Latest?.costAnchor) ?? frame.anchorPrice * 0.995
  const v1Vol = Math.max(0.05, pos(v1Latest?.annualVol) ?? effectiveIv * 0.85)
  const v1Mr =
    v1States.length >= 5
      ? meanReversionHalfLife({ costDistanceSeries: v1States.map((s) => s.costDistance ?? 0) })
      : null
  const v2Mr =
    frame.orthogonalMr ??
    (prefixRows && v1States.length === prefixRows.length
      ? decomposeAnchoredMeanReversion({
          priceSeries: prefixRows.map((r) => r.close),
          anchorSeries: v1States.map((s) => s.costAnchor),
        })
      : null)

  const padeCriticalBars = Math.ceil((annualBars * 2 * Math.PI) / Math.max(0.04, v1Vol * v1Vol))
  const minHorizon = Math.max(1, Math.round(effectiveHorizon * 0.25))
  const maxHorizon = Math.max(
    minHorizon + HORIZON_STEPS - 1,
    Math.round(effectiveHorizon * 3.5),
    Math.round(padeCriticalBars * 1.35),
  )
  const minPrice = Math.max(1e-8, deltaBand.long.low * 0.88)
  const maxPrice = deltaBand.long.high * 1.12
  const sqrtLow = Math.sqrt(deltaBand.long.low)
  const sqrtHigh = Math.sqrt(deltaBand.long.high)
  const sqrtSpan = Math.max(1e-12, sqrtHigh - sqrtLow)

  const horizonAxis = []
  const priceAxis = []
  for (let pIdx = 0; pIdx < PRICE_STEPS; pIdx += 1) {
    priceAxis.push(minPrice + ((maxPrice - minPrice) * pIdx) / (PRICE_STEPS - 1))
  }

  let padeBlowupCells = 0
  const polaritySign = surfacePolarity < 0 ? -1 : 1
  const grid = []

  for (let hIdx = 0; hIdx < HORIZON_STEPS; hIdx += 1) {
    const hBars = Math.max(1, Math.round(minHorizon + ((maxHorizon - minHorizon) * hIdx) / (HORIZON_STEPS - 1)))
    horizonAxis.push(hBars)

    const v2RowBand = getExponentialDeltaBands({
      entryPrice: frame.anchorPrice,
      horizonBars: hBars,
      iv: effectiveIv,
      deltaSlope: effectiveSlope,
      barsPerYear: annualBars,
      feeRate: safeArb,
    })
    const bandCost = v2RowBand.long.cost
    const bandLow = v2RowBand.long.low
    const bandHigh = v2RowBand.long.high
    const ratio = v2RowBand.longRatio

    const rowCells = []
    for (let pIdx = 0; pIdx < PRICE_STEPS; pIdx += 1) {
      const price = priceAxis[pIdx]
      const logShock = Math.abs(Math.log(price / Math.max(1e-8, v1Anchor)))
      const stressIv = Math.max(v1Vol, logShock * Math.sqrt(annualBars / Math.max(1, hBars)) * 3.2)
      const v1Band = getDeltaBands({
        entryPrice: v1Anchor,
        horizonBars: hBars,
        iv: stressIv,
        deltaSlope: effectiveSlope,
        barsPerYear: annualBars,
        mode: 'pade-legacy',
      })
      const v2StressBand = getExponentialDeltaBands({
        entryPrice: frame.anchorPrice,
        horizonBars: hBars,
        iv: stressIv,
        deltaSlope: effectiveSlope,
        barsPerYear: annualBars,
      })

      const v1Blowup = !v1Band || !(v1Band.wave < 1)
      if (v1Blowup) padeBlowupCells += 1

      const v2Val = concentratedLpValue(price, bandCost, ratio) ?? price
      const v1Val = v1Band ? (concentratedLpValue(price, v1Band.long.cost, v1Band.longRatio) ?? price) : price * 1.45
      const v2Slope = concentratedLpDerivative(price, bandCost, ratio) ?? 0
      const v2Curv = concentratedLpCurvature(price, bandCost, ratio) ?? 0
      const divergence = v1Blowup
        ? (v2StressBand.long.high - price) / frame.markPrice
        : (v2Val - v1Val) / frame.markPrice
      const v1ErrorMag = v1Blowup ? 0.8 + (stressIv - 0.5) * 0.25 : Math.abs(v2Val - v1Val) / frame.markPrice

      rowCells.push({
        hIndex: hIdx,
        pIndex: pIdx,
        price,
        sqrtPrice: Math.sqrt(price),
        sqrtCoord: (Math.sqrt(price) - sqrtLow) / sqrtSpan,
        horizonBars: hBars,
        bandLow,
        bandCost,
        bandHigh,
        ratio,
        value: v2Val,
        v1Value: v1Val,
        v1Blowup,
        v1Wave: stressIv * Math.sqrt(hBars / (annualBars * 2 * Math.PI)),
        v2Wave: v2StressBand.omega,
        v1Upper: v1Band?.long?.high ?? null,
        v2Upper: v2StressBand.long.high,
        slope: v2Slope,
        curvature: v2Curv,
        bleedPerBar: divergence,
        effectiveBleedPerBar: v1ErrorMag,
        hysteresisBuffer: 0,
        forkElevation: polaritySign >= 0 ? divergence : -v1ErrorMag,
        inRange: price > bandLow && price < bandHigh,
        zone: v1Blowup ? 'pade-blowup' : price > bandLow && price < bandHigh ? 'v2-truth' : 'v1-drift',
      })
    }
    grid.push(rowCells)
  }

  const v1StaticWeights = [0.25, 0.35, 0.4]
  const v1LadderRungs =
    side === 'sell'
      ? deriveSqrtPriceLadderRungs({
          signalClose: frame.markPrice,
          ceilingPrice: sqrtLinearization?.effectiveCeiling ?? frame.markPrice * 1.03,
          side: 'sell',
          weights: v1StaticWeights,
        })
      : deriveSqrtPriceLadderRungs({
          signalClose: frame.markPrice,
          floorPrice: sqrtLinearization?.effectiveFloor ?? frame.markPrice * 0.97,
          side: 'buy',
          weights: v1StaticWeights,
        })
  const v2Rungs = sqrtLinearization?.rungs ?? []
  const zeroedRungCount = v2Rungs.filter((r) => r.blocked || (r.weight ?? 0) === 0).length

  return {
    sceneId: 'v1-vs-v2-fork',
    surfacePolarity,
    side,
    effectiveIv,
    effectiveSlope,
    effectiveHorizon,
    waveClamped: false,
    deltaBand,
    horizonAxis,
    priceAxis,
    grid,
    sqrtLinearization,
    forkDiagnostics: {
      v1Anchor,
      v2Anchor: frame.anchorPrice,
      anchorDriftGapPct: (frame.anchorPrice - v1Anchor) / frame.anchorPrice,
      v1Rho: v1Mr?.arCoefficient ?? null,
      v1IsMonotonic: Boolean(v1Mr?.isMonotonicDecay),
      v2KappaPAdj: v2Mr?.kappaPAdj ?? frame.kappaPAdj ?? null,
      v2AnchorCollapse: Boolean(v2Mr?.anchorCollapseDetected ?? frame.anchorCollapseDetected),
      v2Regime: v2Mr?.regime ?? frame.mrRegime ?? 'unknown',
      padeBlowupCells,
      totalCells: HORIZON_STEPS * PRICE_STEPS,
      v1StaticWeights,
      v1LadderRungs,
      v2OptimalWeights: v2Rungs.map((r) => r.weight ?? 0),
      zeroedRungCount,
    },
  }
}
