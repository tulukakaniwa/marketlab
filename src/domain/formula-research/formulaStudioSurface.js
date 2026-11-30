import {
  computeExactConvexityBleed,
  concentratedLpCurvature,
  concentratedLpDerivative,
  concentratedLpValue,
} from '../formulas/exactConvexityBleed.js'
import { getExponentialDeltaBands, invertExponentialDeltaBand } from '../formulas/exponentialDeltaBands.js'
import { rangeV3ImpermanentLoss } from '../formulas/lp.js'
import { optimizeConditionalLadderWeights } from '../strategy-planning/conditionalLadderOptimizer.js'
import {
  clampStopPrice,
  deriveSqrtPriceLadderRungs,
  resolveCrowdingSkewedRungs,
} from '../strategy-planning/makerLadderRules.js'
import { buildTacticalBallisticsSurface, simulateForwardBallistics } from './formulaStudioBallistics.js'
import { buildOuWaveSurface } from './formulaStudioOuWaveScene.js'
import { computeSurfaceIsoContour } from './formulaStudioTacticalTools.js'

export const DEFAULT_DELTA_SLOPE = 0.5
const HORIZON_STEPS = 13
const PRICE_STEPS = 25

const clampVal = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const safeNum = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback)
const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)

export function buildFormulaStudioSurface({
  frame,
  annualBars,
  sceneId = 'tactical-ballistics',
  surfacePolarity = 1,
  sideMode = 'auto',
  ivDelta = 0,
  slopeDelta = 0,
  horizonDelta = 0,
  arbFriction = 0,
  rebalanceCost = 0,
  fundingCrowding = 0,
  feeRate = 0.001,
  slippageRate = 0.0002,
  stopPriceOverride = null,
  targetPriceOverride = null,
  stressJumpSigma = 0,
} = {}) {
  if (!frame || !(frame.anchorPrice > 0) || !(frame.markPrice > 0) || !(annualBars > 0)) return null
  const resolvedSide =
    sideMode === 'buy' || sideMode === 'sell'
      ? sideMode
      : (frame.side ?? (frame.markPrice <= frame.anchorPrice ? 'buy' : 'sell'))
  const baseIv = Math.max(1e-4, safeNum(frame.yangZhangAnnualVol ?? frame.annualVol, 0.35))
  const effectiveIv = Math.max(1e-4, baseIv + safeNum(ivDelta))
  const effectiveSlope = clampVal(DEFAULT_DELTA_SLOPE + safeNum(slopeDelta), 0, 1)
  const effectiveHorizon = Math.max(1, Math.round(safeNum(frame.horizonBars, 6) + safeNum(horizonDelta)))
  const safeArb = Math.max(0, safeNum(arbFriction))
  const safeRebal = Math.max(0, safeNum(rebalanceCost))
  const safeCrowding = safeNum(fundingCrowding)
  const safeFee = Math.max(0, safeNum(feeRate, 0.001))
  const safeSlip = Math.max(0, safeNum(slippageRate, 0.0002))
  const deltaBand = getExponentialDeltaBands({
    entryPrice: frame.anchorPrice,
    horizonBars: effectiveHorizon,
    iv: effectiveIv,
    deltaSlope: effectiveSlope,
    barsPerYear: annualBars,
    feeRate: safeArb,
  })
  if (!deltaBand) return null

  const sqrtLinearization = buildConditionalSqrtLinearization({
    markPrice: frame.markPrice,
    anchorPrice: frame.anchorPrice,
    side: resolvedSide,
    deltaBand,
    effectiveIv,
    annualBars,
    kappaP: Math.max(0, safeNum(frame.kappaPAdj, 0.05)),
    muA: safeNum(frame.muA, 0),
    safeCrowding,
    feeRate: safeFee,
    slippageRate: safeSlip,
    stopPriceOverride,
    targetPriceOverride,
  })

  const runBallistics = (stopP, targetP) =>
    simulateForwardBallistics({
      spotPrice: frame.markPrice,
      anchorPrice: frame.anchorPrice,
      stopPrice: stopP,
      targetPrice: targetP,
      rungs: sqrtLinearization.rungs,
      side: resolvedSide,
      kappaP: Math.max(0, safeNum(frame.kappaPAdj, 0.05)),
      muA: safeNum(frame.muA, 0),
      sigmaAnnual: effectiveIv,
      barsPerYear: annualBars,
      horizonBars: effectiveHorizon,
      feeRate: safeFee,
      slippageRate: safeSlip,
      stressJumpSigma,
    })

  if (sceneId === 'tactical-ballistics') {
    const builtBal = buildTacticalBallisticsSurface({
      frame,
      annualBars,
      effectiveIv,
      effectiveSlope,
      effectiveHorizon,
      safeArb,
      safeFee,
      safeSlip,
      stressJumpSigma,
      surfacePolarity,
      side: resolvedSide,
      sqrtLinearization,
    })
    if (!builtBal) return null
    return {
      ...builtBal,
      breakevenContour: computeSurfaceIsoContour(builtBal.grid, (c) => c?.netEdgeBps ?? 0, 0),
    }
  }

  if (sceneId === 'ou-barrier-wave') {
    const builtWave = buildOuWaveSurface({
      frame,
      annualBars,
      effectiveIv,
      effectiveSlope,
      effectiveHorizon,
      safeArb,
      surfacePolarity,
      side: resolvedSide,
      sqrtLinearization,
    })
    if (!builtWave) return null
    return {
      ...builtWave,
      ballistics: runBallistics(builtWave.wallTelemetry.stopWallPrice, builtWave.wallTelemetry.targetWallPrice),
      breakevenContour: computeSurfaceIsoContour(builtWave.grid, (c) => c?.normDensity ?? 0, 0.25),
    }
  }

  const inversion = invertExponentialDeltaBand({
    lowerPrice: deltaBand.long.low,
    upperPrice: deltaBand.long.high,
    entryPrice: frame.anchorPrice,
    horizonBars: effectiveHorizon,
    barsPerYear: annualBars,
    realizedVol: baseIv,
    feeRate: safeArb,
  })

  const valueAtMark = concentratedLpValue(frame.markPrice, deltaBand.long.cost, deltaBand.longRatio)
  const slopeAtMark = concentratedLpDerivative(frame.markPrice, deltaBand.long.cost, deltaBand.longRatio)
  const curvAtMark = concentratedLpCurvature(frame.markPrice, deltaBand.long.cost, deltaBand.longRatio) ?? 0
  const sigmaDiffBar = effectiveIv / Math.sqrt(annualBars)
  const rawBleedMark = 0.5 * Math.abs(curvAtMark) * frame.markPrice * frame.markPrice * sigmaDiffBar * sigmaDiffBar
  const exactMark = computeExactConvexityBleed({
    price: frame.markPrice,
    nextPrice: null,
    sigmaDiffBar,
    sigmaJumpBar: 0,
    feeRate: safeArb + safeRebal * 0.5,
    C: deltaBand.long.cost,
    r: deltaBand.longRatio,
  })
  const effectiveBleedQuote = exactMark?.totalBleed ?? rawBleedMark
  const curvatureAtMark = {
    curvature: curvAtMark,
    bleedPerBar: rawBleedMark,
    bleedRatePerBar: rawBleedMark / frame.markPrice,
    effectiveBleedPerBar: effectiveBleedQuote,
    effectiveBleedRatePerBar: effectiveBleedQuote / frame.markPrice,
    hysteresisBuffer: sigmaDiffBar > 0 ? (safeArb + safeRebal) / sigmaDiffBar : 0,
    exactBleed: exactMark,
  }

  const minHorizon = Math.max(1, Math.round(effectiveHorizon * 0.25))
  const maxHorizon = Math.max(minHorizon + HORIZON_STEPS - 1, Math.round(effectiveHorizon * 2))
  const minPrice = Math.max(1e-8, deltaBand.long.low * 0.88)
  const maxPrice = deltaBand.long.high * 1.12
  const sqrtLow = Math.sqrt(deltaBand.long.low)
  const sqrtHigh = Math.sqrt(deltaBand.long.high)
  const sqrtSpan = Math.max(1e-12, sqrtHigh - sqrtLow)

  const horizonAxis = []
  const priceAxis = Array.from(
    { length: PRICE_STEPS },
    (_, pIdx) => minPrice + ((maxPrice - minPrice) * pIdx) / (PRICE_STEPS - 1),
  )
  const polaritySign = surfacePolarity < 0 ? -1 : surfacePolarity === 0 ? 0 : 1
  const grid = []

  for (let hIdx = 0; hIdx < HORIZON_STEPS; hIdx += 1) {
    const hBars = Math.max(1, Math.round(minHorizon + ((maxHorizon - minHorizon) * hIdx) / (HORIZON_STEPS - 1)))
    horizonAxis.push(hBars)
    const rowBand = getExponentialDeltaBands({
      entryPrice: frame.anchorPrice,
      horizonBars: hBars,
      iv: effectiveIv,
      deltaSlope: effectiveSlope,
      barsPerYear: annualBars,
      feeRate: safeArb,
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
      const rawValue = concentratedLpValue(price, bandCost, ratio) ?? price
      const value = resolvedSide === 'sell' ? bandCost + price - rawValue : rawValue
      const slope = concentratedLpDerivative(price, bandCost, ratio) ?? 0
      const curvature = concentratedLpCurvature(price, bandCost, ratio) ?? 0
      const rawBleed = 0.5 * Math.abs(curvature) * price * price * sigmaDiffBar * sigmaDiffBar
      const exactCell = computeExactConvexityBleed({
        price,
        nextPrice: frame.markPrice,
        sigmaDiffBar,
        sigmaJumpBar: 0,
        feeRate: safeArb + safeRebal * 0.5,
        C: bandCost,
        r: ratio,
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
      const polarityScore =
        polaritySign > 0
          ? (rawValue - price) / frame.markPrice
          : polaritySign < 0
            ? (exactCell?.bregmanLoss ?? 0) / frame.markPrice
            : Math.abs(curvature) * price * price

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
        rawLpValue: rawValue,
        slope,
        curvature,
        bleedPerBar: rawBleed,
        effectiveBleedPerBar: exactCell?.diffusionBleed ?? rawBleed,
        exactBregmanLoss: exactCell?.bregmanLoss ?? 0,
        hysteresisBuffer: curvatureAtMark.hysteresisBuffer,
        v3Il: il?.rangeV3Il ?? 0,
        polarityScore,
        inRange,
        zone,
      })
    }
    grid.push(rowCells)
  }

  const ballistics = runBallistics(sqrtLinearization.stopPrice, sqrtLinearization.targetPrice)
  const feeCarryPerBar = safeNum(frame.netCarryPerBar, safeNum(frame.feeCarryPerBar, 0))
  for (let hIdx = 0; hIdx < grid.length; hIdx += 1) {
    for (let pIdx = 0; pIdx < grid[hIdx].length; pIdx += 1) {
      const c = grid[hIdx][pIdx]
      c.netEdgeBps =
        (feeCarryPerBar * c.horizonBars - c.exactBregmanLoss / frame.markPrice) * (surfacePolarity < 0 ? -1 : 1) * 1e4
    }
  }

  return {
    sceneId: 'spacetime-surface',
    surfacePolarity,
    side: resolvedSide,
    effectiveIv,
    effectiveSlope,
    effectiveHorizon,
    waveClamped: false,
    deltaBand,
    inversion,
    valueAtMark,
    slopeAtMark,
    curvatureAtMark,
    horizonAxis,
    priceAxis,
    grid,
    sqrtLinearization,
    ballistics,
    wallTelemetry: {
      side: resolvedSide,
      targetWallPrice: sqrtLinearization.targetPrice,
      stopWallPrice: sqrtLinearization.stopPrice,
      anchorPrice: frame.anchorPrice,
      uTargetProb: ballistics.ouTargetProb,
      stopProb: ballistics.ouStopProb,
      expectedBars: ballistics.ouExpectedBars,
    },
    breakevenContour: computeSurfaceIsoContour(grid, (c) => c?.netEdgeBps ?? 0, 0),
  }
}

function buildConditionalSqrtLinearization({
  markPrice,
  anchorPrice,
  side,
  deltaBand,
  effectiveIv,
  annualBars,
  kappaP,
  muA,
  safeCrowding,
  feeRate,
  slippageRate,
  stopPriceOverride = null,
  targetPriceOverride = null,
}) {
  const low = deltaBand.long.low
  const high = deltaBand.long.high
  const sqrtLow = Math.sqrt(low)
  const sqrtHigh = Math.sqrt(high)
  const isSell = side === 'sell'

  let stopPrice
  let effectiveFloor = null
  let effectiveCeiling = null
  let baseRungs
  let targetPrice

  if (!isSell) {
    const candidateFloor = low < markPrice ? low : markPrice * 0.96
    const defaultStop = clampStopPrice({
      side: 'buy',
      entryPrice: markPrice,
      candidateStop: candidateFloor * 0.99,
      maxRiskDistance: 0.12,
      minStopBuffer: 0.002,
    })
    stopPrice = pos(stopPriceOverride)
      ? Math.max(markPrice * 0.65, Math.min(markPrice * 0.995, Number(stopPriceOverride)))
      : defaultStop
    const minFloorAboveStop =
      stopPrice * 1.005 < markPrice * 0.996 ? stopPrice * 1.005 : stopPrice + (markPrice - stopPrice) * 0.08
    effectiveFloor = Math.min(
      markPrice * 0.999,
      Math.max(pos(stopPriceOverride) ? stopPrice * 1.006 : candidateFloor, minFloorAboveStop),
    )
    baseRungs = deriveSqrtPriceLadderRungs({ signalClose: markPrice, floorPrice: effectiveFloor, side: 'buy' })
    const defaultTarget = Math.max(anchorPrice, high)
    targetPrice = pos(targetPriceOverride)
      ? Math.max(markPrice * 1.005, Math.min(markPrice * 1.75, Number(targetPriceOverride)))
      : defaultTarget
  } else {
    const shortHigh = deltaBand.short.high
    const shortLow = deltaBand.short.low
    const candidateCeiling = shortHigh > markPrice ? shortHigh : markPrice * 1.04
    const defaultStop = clampStopPrice({
      side: 'sell',
      entryPrice: markPrice,
      candidateStop: candidateCeiling * 1.01,
      maxRiskDistance: 0.12,
      minStopBuffer: 0.002,
    })
    stopPrice = pos(stopPriceOverride)
      ? Math.min(markPrice * 1.45, Math.max(markPrice * 1.005, Number(stopPriceOverride)))
      : defaultStop
    const maxCeilBelowStop =
      stopPrice * 0.995 > markPrice * 1.004 ? stopPrice * 0.995 : stopPrice - (stopPrice - markPrice) * 0.08
    effectiveCeiling = Math.max(
      markPrice * 1.001,
      Math.min(pos(stopPriceOverride) ? stopPrice * 0.994 : candidateCeiling, maxCeilBelowStop),
    )
    baseRungs = deriveSqrtPriceLadderRungs({ signalClose: markPrice, ceilingPrice: effectiveCeiling, side: 'sell' })
    const defaultTarget = Math.min(anchorPrice, shortLow)
    targetPrice = pos(targetPriceOverride)
      ? Math.min(markPrice * 0.995, Math.max(markPrice * 0.45, Number(targetPriceOverride)))
      : defaultTarget
  }

  const skewed =
    baseRungs.length && (isSell ? stopPrice > baseRungs.at(-1).limitPrice : stopPrice < baseRungs.at(-1).limitPrice)
      ? resolveCrowdingSkewedRungs({ markPrice, stopPrice, rungs: baseRungs, side, fundingCrowding: safeCrowding })
      : null
  const skewedRungs = skewed?.rungs ?? baseRungs

  const opt = optimizeConditionalLadderWeights({
    side,
    spotPrice: markPrice,
    rungs: skewedRungs,
    targetPrice,
    stopPrice,
    anchorPrice,
    kappaP,
    muA,
    sigmaAnnual: effectiveIv,
    barsPerYear: annualBars,
    fundingRate: safeCrowding,
    feeRate,
    slippageRate,
  })

  const rungs = skewedRungs.map((r, idx) => ({
    ...r,
    side,
    weight: opt.weights[idx] ?? 0,
    fillProb: opt.rungMetrics[idx]?.fillProb ?? 0,
    conditionalWinProb: opt.rungMetrics[idx]?.conditionalWinProb ?? 0,
    netMarginalExpectation: opt.rungMetrics[idx]?.netMarginalExpectation ?? 0,
    blocked: Boolean(opt.rungMetrics[idx]?.blocked),
  }))

  const sqrtSteps = []
  for (let i = 1; i < rungs.length; i += 1) {
    sqrtSteps.push(Math.abs(Math.sqrt(rungs[i - 1].limitPrice) - Math.sqrt(rungs[i].limitPrice)))
  }

  return {
    side,
    sqrtLow,
    sqrtHigh,
    sqrtSpan: Math.max(1e-12, sqrtHigh - sqrtLow),
    stopPrice,
    targetPrice: pos(targetPrice) ?? markPrice,
    effectiveFloor,
    effectiveCeiling,
    deltaSqrtSteps: sqrtSteps,
    skewFraction: skewed?.skewFraction ?? 0,
    allBlocked: opt.allBlocked,
    fallbackMode: opt.fallbackMode,
    rungs,
  }
}
