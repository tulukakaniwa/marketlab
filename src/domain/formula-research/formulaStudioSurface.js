import {
  getDeltaBandCurvature,
  getDeltaBandCurvatureBleed,
  getDeltaBandSlope,
  getDeltaBandValue,
  getDeltaBands,
  invertDeltaBand,
  rangeV3ImpermanentLoss,
} from '../formulas/core.js'
import { fundingCrowdingLadderSkew } from '../formulas/frontierMicrostructure.js'
import { clampStopPrice, deriveSqrtPriceLadderRungs } from '../strategy-planning/makerLadderRules.js'

export const DEFAULT_DELTA_SLOPE = 0.5
export const MAX_WAVE = 0.95
const HORIZON_STEPS = 13
const PRICE_STEPS = 25

function clampVal(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v))
}

function safeNum(v, fallback = 0) {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

export function buildFormulaStudioSurface({
  frame,
  annualBars,
  ivDelta = 0,
  slopeDelta = 0,
  horizonDelta = 0,
  arbFriction = 0,
  rebalanceCost = 0,
  fundingCrowding = 0,
} = {}) {
  if (!frame || !(frame.anchorPrice > 0) || !(frame.markPrice > 0) || !(annualBars > 0)) {
    return null
  }

  const baseIv = Math.max(1e-4, safeNum(frame.annualVol, 0.35))
  const rawIv = Math.max(1e-4, baseIv + safeNum(ivDelta))
  const effectiveSlope = clampVal(DEFAULT_DELTA_SLOPE + safeNum(slopeDelta), 0, 1)
  const effectiveHorizon = Math.max(1, Math.round(safeNum(frame.horizonBars, 6) + safeNum(horizonDelta)))
  const safeArb = Math.max(0, safeNum(arbFriction))
  const safeRebal = Math.max(0, safeNum(rebalanceCost))
  const safeCrowding = safeNum(fundingCrowding)

  const tau = effectiveHorizon / (annualBars * 2 * Math.PI)
  const timeScale = Math.sqrt(tau)
  const rawWave = rawIv * timeScale
  const waveClamped = rawWave > MAX_WAVE
  const effectiveIv = waveClamped && timeScale > 0 ? MAX_WAVE / timeScale : rawIv

  const deltaBand = getDeltaBands({
    entryPrice: frame.anchorPrice,
    horizonBars: effectiveHorizon,
    iv: effectiveIv,
    deltaSlope: effectiveSlope,
    barsPerYear: annualBars,
  })
  if (!deltaBand) return null

  const inversion = invertDeltaBand({
    lowerPrice: deltaBand.long.low,
    upperPrice: deltaBand.long.high,
    entryPrice: frame.anchorPrice,
    horizonBars: effectiveHorizon,
    barsPerYear: annualBars,
    realizedVol: baseIv,
  })

  const valueAtMark = getDeltaBandValue({
    price: frame.markPrice,
    cost: deltaBand.long.cost,
    ratio: deltaBand.longRatio,
  })
  const slopeAtMark = getDeltaBandSlope({
    price: frame.markPrice,
    cost: deltaBand.long.cost,
    ratio: deltaBand.longRatio,
  })
  const curvatureAtMark = getDeltaBandCurvatureBleed({
    price: frame.markPrice,
    cost: deltaBand.long.cost,
    ratio: deltaBand.longRatio,
    annualVol: effectiveIv,
    barsPerYear: annualBars,
    arbFriction: safeArb,
    rebalanceCost: safeRebal,
  })

  const minHorizon = Math.max(1, Math.round(effectiveHorizon * 0.25))
  const maxHorizon = Math.max(minHorizon + HORIZON_STEPS - 1, Math.round(effectiveHorizon * 2))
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

  const grid = []
  for (let hIdx = 0; hIdx < HORIZON_STEPS; hIdx += 1) {
    const hBars = Math.max(1, Math.round(minHorizon + ((maxHorizon - minHorizon) * hIdx) / (HORIZON_STEPS - 1)))
    horizonAxis.push(hBars)
    const rowTau = hBars / (annualBars * 2 * Math.PI)
    const rowScale = Math.sqrt(rowTau)
    const rowIv = rowScale > 0 && effectiveIv * rowScale > MAX_WAVE ? MAX_WAVE / rowScale : effectiveIv
    const rowBand = getDeltaBands({
      entryPrice: frame.anchorPrice,
      horizonBars: hBars,
      iv: rowIv,
      deltaSlope: effectiveSlope,
      barsPerYear: annualBars,
    })
    const bandCost = rowBand.long.cost
    const bandLow = rowBand.long.low
    const bandHigh = rowBand.long.high
    const ratio = rowBand.longRatio

    const rowCells = []
    for (let pIdx = 0; pIdx < PRICE_STEPS; pIdx += 1) {
      const price = priceAxis[pIdx]
      const sqrtPrice = Math.sqrt(price)
      const sqrtCoord = (sqrtPrice - sqrtLow) / sqrtSpan
      const value = getDeltaBandValue({ price, cost: bandCost, ratio })
      const slope = getDeltaBandSlope({ price, cost: bandCost, ratio })
      const curvature = getDeltaBandCurvature({ price, cost: bandCost, ratio })
      const bleed = getDeltaBandCurvatureBleed({
        price,
        cost: bandCost,
        ratio,
        annualVol: rowIv,
        barsPerYear: annualBars,
        arbFriction: safeArb,
        rebalanceCost: safeRebal,
      })
      const il = rangeV3ImpermanentLoss({
        markPrice: price,
        startPrice: frame.anchorPrice,
        lowerPrice: bandLow,
        upperPrice: bandHigh,
        liquidity: 1,
      })
      const inRange = price > bandLow && price < bandHigh
      const zone = price <= bandLow ? 'lower-cliff' : price >= bandHigh ? 'upper-cliff' : 'lp-carry-well'

      rowCells.push({
        hIndex: hIdx,
        pIndex: pIdx,
        price,
        sqrtPrice,
        sqrtCoord,
        horizonBars: hBars,
        bandLow,
        bandCost,
        bandHigh,
        ratio,
        value,
        slope,
        curvature,
        bleedPerBar: bleed?.bleedPerBar ?? 0,
        effectiveBleedPerBar: bleed?.effectiveBleedPerBar ?? 0,
        hysteresisBuffer: bleed?.hysteresisBuffer ?? 0,
        v3Il: il?.rangeV3Il ?? 0,
        inRange,
        zone,
      })
    }
    grid.push(rowCells)
  }

  const sqrtLinearization = buildSqrtLinearization({
    markPrice: frame.markPrice,
    deltaBand,
    safeCrowding,
  })

  return {
    effectiveIv,
    effectiveSlope,
    effectiveHorizon,
    waveClamped,
    deltaBand,
    inversion,
    valueAtMark,
    slopeAtMark,
    curvatureAtMark,
    horizonAxis,
    priceAxis,
    grid,
    sqrtLinearization,
  }
}

function buildSqrtLinearization({ markPrice, deltaBand, safeCrowding }) {
  const low = deltaBand.long.low
  const high = deltaBand.long.high
  const sqrtLow = Math.sqrt(low)
  const sqrtHigh = Math.sqrt(high)
  const upperStart = markPrice
  const candidateFloor = low < upperStart ? low : upperStart * 0.96
  const stopPrice = clampStopPrice({
    side: 'buy',
    entryPrice: upperStart,
    candidateStop: candidateFloor * 0.99,
    maxRiskDistance: 0.12,
    minStopBuffer: 0.002,
  })
  const minFloorAboveStop =
    stopPrice * 1.005 < upperStart * 0.996 ? stopPrice * 1.005 : stopPrice + (upperStart - stopPrice) * 0.05
  const effectiveFloor = Math.min(upperStart * 0.999, Math.max(candidateFloor, minFloorAboveStop))
  const baseRungs = deriveSqrtPriceLadderRungs({
    signalClose: upperStart,
    floorPrice: effectiveFloor,
    side: 'buy',
  })
  const skewed =
    baseRungs.length && stopPrice < baseRungs.at(-1).limitPrice
      ? fundingCrowdingLadderSkew({
          markPrice: upperStart,
          stopPrice,
          rungs: baseRungs,
          fundingCrowding: safeCrowding,
        })
      : null

  const rungs = skewed?.rungs ?? baseRungs
  const sqrtSteps = []
  for (let i = 1; i < rungs.length; i += 1) {
    sqrtSteps.push(Math.abs(Math.sqrt(rungs[i - 1].limitPrice) - Math.sqrt(rungs[i].limitPrice)))
  }

  return {
    sqrtLow,
    sqrtHigh,
    sqrtSpan: Math.max(1e-12, sqrtHigh - sqrtLow),
    stopPrice,
    effectiveFloor,
    deltaSqrtSteps: sqrtSteps,
    skewFraction: skewed?.skewFraction ?? 0,
    rungs,
  }
}
