import { getDeltaBandCurvatureBleed, getDeltaBandValue, getDeltaBands } from '../formulas/core.js'
import {
  computeFiniteHorizonCore,
  computePeriodVolatilityZ,
  deriveFiniteQuantileHorizon,
} from '../formulas/recoveryHorizonAudit.js'
import { buildMarketStatePath } from '../market-data/cost.js'
import { analyzeIntradayMicrostructure, resolveIntradaySlotSpec } from '../market-data/intradayMicrostructure.js'
import { resolveAnnualBarsBasis, resolveBarsPerYear } from '../market-data/tdpy.js'
import { buildCausalStatePath } from '../market-model/causalStatePath.js'
import { solveFirstPassage } from '../market-model/firstPassage.js'
import { evaluateIntradayLpState } from '../strategy-planning/intradayLpHybridEngine.js'
import { buildCausalSlotImpliedVolQuantiles } from '../strategy-planning/intradayStrategySignals.js'
import {
  clampStopPrice,
  computeConstantRiskWeight,
  deriveSqrtPriceLadderRungs,
  evaluateFeeBarrier,
  resolveCrowdingSkewedRungs,
} from '../strategy-planning/makerLadderRules.js'

const MAX_PLAYBACK_WAVE = 0.95
const PASSAGE_GRID_SIZE = 15
const PASSAGE_MAX_SESSIONS = 24

const BARS_TO_INTERVAL = Object.freeze({
  525600: '1m',
  105120: '5m',
  35040: '15m',
  8760: '1h',
  2190: '4h',
  365: '1d',
  252: '1d',
  242: '1d',
})

export function resolveStudioAnnualBarsAndInterval({ rows, interval, barsPerYear, tradingDaysPerYear, sample } = {}) {
  const basis = resolveAnnualBarsBasis({ barsPerYear, tradingDaysPerYear })
  let resolvedInterval = interval ? resolveIntradaySlotSpec([], { interval }).interval : null
  if (!resolvedInterval && basis.barsPerYear && BARS_TO_INTERVAL[basis.barsPerYear]) {
    resolvedInterval = BARS_TO_INTERVAL[basis.barsPerYear]
  }
  if (!resolvedInterval && Array.isArray(rows) && rows.length >= 2) {
    // Prefix-invariant probe on leading <= 6 bars only so future rows never change inferred interval
    resolvedInterval = resolveIntradaySlotSpec(rows.slice(0, Math.min(rows.length, 6))).interval
  }
  resolvedInterval = resolvedInterval ?? '1d'
  const annualBars =
    basis.barsPerYear ??
    resolveBarsPerYear({
      sample: sample ?? { market: '加密' },
      interval: resolvedInterval,
      tradingDaysPerYear,
    }).barsPerYear ??
    resolveBarsPerYear({
      sample: { market: '加密' },
      interval: resolvedInterval,
    }).barsPerYear
  return { annualBars, interval: resolvedInterval }
}

/**
 * Strictly prefix-causal bar-by-bar Formula Studio playback builder.
 * Every playbackFrames[t] depends ONLY on rows[0..t], never on rows.length or cursor.
 */
export function buildFormulaStudioPlayback({
  rows,
  tradingDaysPerYear = null,
  barsPerYear = null,
  interval = null,
  sample = null,
  targetQuantile = 0.68,
  feeRate = 0.001,
  arbFriction = 0,
  rebalanceCost = 0,
  fundingRate = null,
  perpTwap = null,
  spotTwap = null,
} = {}) {
  const { annualBars, interval: resolvedInterval } = resolveStudioAnnualBarsAndInterval({
    rows,
    interval,
    barsPerYear,
    tradingDaysPerYear,
    sample,
  })
  if (!Array.isArray(rows) || rows.length < 5 || !positive(annualBars)) {
    return { status: 'insufficient', annualBars, interval: resolvedInterval, frames: [] }
  }

  const safeQ = Math.min(1 - 1e-6, Math.max(1e-4, Number.isFinite(targetQuantile) ? targetQuantile : 0.68))
  const safeFee = Number.isFinite(feeRate) && feeRate >= 0 ? feeRate : 0.001
  const safeArb = Number.isFinite(arbFriction) && arbFriction >= 0 ? arbFriction : 0
  const safeRebal = Number.isFinite(rebalanceCost) && rebalanceCost >= 0 ? rebalanceCost : 0
  const fundingPerBar = resolvePerBarFunding({ fundingRate, perpTwap, spotTwap, annualBars })
  const fundingCrowding = resolveFundingCrowding({ fundingRate, perpTwap, spotTwap })

  const marketStates = buildMarketStatePath(rows, annualBars)
  const microPath = analyzeIntradayMicrostructure(rows, {
    interval: resolvedInterval,
    barsPerYear: annualBars,
    sample,
    marketStates,
  }).path
  const slotQuantiles = buildCausalSlotImpliedVolQuantiles(rows, marketStates, microPath, annualBars)
  const causalStates = buildCausalStatePath(rows, { tradingDaysPerYear: annualBars })

  let validDistCount = 0
  let prevDist = null
  let sumXY = 0
  let sumX2 = 0
  const frames = new Array(rows.length)

  for (let t = 0; t < rows.length; t += 1) {
    const row = rows[t]
    const market = marketStates[t]
    const micro = microPath[t]
    const causalState = causalStates[t]
    const close = positive(row?.close) ?? 1

    const dist = market?.costDistance
    if (Number.isFinite(dist)) {
      if (validDistCount > 0) {
        sumXY += dist * prevDist
        sumX2 += prevDist * prevDist
      }
      prevDist = dist
      validDistCount += 1
    }

    const ar = evaluateCausalAr1(validDistCount, sumXY, sumX2)
    const fallbackHl = Math.max(4, market?.windowSpec?.cost ?? 8)
    const effectiveHl = ar.isMonotonicDecay && positive(ar.halfLifeBars) ? ar.halfLifeBars : fallbackHl

    const anchorPrice =
      positive(market?.costAnchor) ?? positive(micro?.utc24hVwap) ?? positive(micro?.macroAnchor) ?? close
    const annualVol =
      positive(market?.annualVol) ??
      positive(micro?.deseasonalizedVolatility) ??
      (positive(micro?.atrPercent) ? micro.atrPercent * Math.sqrt(annualBars) : 0.35)

    const finiteHorizon = resolveCausalFiniteHorizon({
      close,
      anchorPrice,
      recoveryFraction: safeQ,
      halfLifeBars: effectiveHl,
      annualVol,
      annualBars,
      costDistance: Number.isFinite(dist) ? dist : 0,
    })

    const comparison = {
      q68Bars: computeFiniteHorizonCore({ halfLifeBars: effectiveHl, recoveryFraction: 0.68 }).horizonBars ?? null,
      q95Bars: computeFiniteHorizonCore({ halfLifeBars: effectiveHl, recoveryFraction: 0.95 }).horizonBars ?? null,
      q99Bars: computeFiniteHorizonCore({ halfLifeBars: effectiveHl, recoveryFraction: 0.99 }).horizonBars ?? null,
      q9999Bars: computeFiniteHorizonCore({ halfLifeBars: effectiveHl, recoveryFraction: 0.9999 }).horizonBars ?? null,
    }

    const deltaBand = buildClampedDeltaBand({
      anchorPrice,
      horizonBars: finiteHorizon.horizonBars,
      annualVol,
      annualBars,
    })
    const valueAtMark = deltaBand
      ? getDeltaBandValue({
          price: close,
          cost: deltaBand.long.cost,
          ratio: deltaBand.longRatio,
        })
      : null
    const bleed = deltaBand
      ? getDeltaBandCurvatureBleed({
          price: close,
          cost: deltaBand.long.cost,
          ratio: deltaBand.longRatio,
          annualVol,
          barsPerYear: annualBars,
          arbFriction: safeArb,
          rebalanceCost: safeRebal,
        })
      : null

    const ladder = buildCausalLadderSnapshot({
      close,
      deltaBand,
      targetPrice: finiteHorizon.targetPrice,
      horizonBars: finiteHorizon.horizonBars,
      causalState,
      feeRate: safeFee,
      fundingCrowding,
    })

    const lpState = evaluateIntradayLpState({
      markPrice: close,
      utc24hVwap: micro?.utc24hVwap,
      funding8hVwap: micro?.funding8hVwap,
      deltaLow: deltaBand?.long?.low,
      deltaHigh: deltaBand?.long?.high,
      costLow: market?.costLow,
      costHigh: market?.costHigh,
      fundingCarryPerBar: fundingPerBar,
      curvatureBleedPerBar: bleed?.bleedPerBar ?? null,
      barVol: deltaBand?.barVol ?? null,
      annualVol,
      barsPerYear: annualBars,
      slotVolumeRatio: micro?.slotVolumeRatio ?? 1,
      barRange: Math.max(0, (row?.high ?? close) - (row?.low ?? close)),
      arbFriction: safeArb,
      rebalanceCost: safeRebal,
    })

    frames[t] = {
      index: t,
      date: row?.date ?? null,
      markPrice: close,
      open: positive(row?.open) ?? close,
      high: positive(row?.high) ?? close,
      low: positive(row?.low) ?? close,
      anchorPrice,
      costLow: market?.costLow ?? null,
      costHigh: market?.costHigh ?? null,
      macroAnchor: micro?.macroAnchor ?? null,
      macroTrend: micro?.macroTrend ?? 'neutral',
      utc24hVwap: micro?.utc24hVwap ?? null,
      funding8hVwap: micro?.funding8hVwap ?? null,
      sessionId: micro?.sessionId ?? 'unknown',
      displaySessionLabel: micro?.displaySessionLabel ?? micro?.sessionLabel ?? '未知时段',
      slotVolumeRatio: micro?.slotVolumeRatio ?? 1,
      slotImpliedVolQuantile: slotQuantiles[t] ?? null,
      annualVol,
      arCoefficient: ar.arCoefficient,
      isMonotonicDecay: ar.isMonotonicDecay,
      decayMode: ar.decayMode,
      halfLifeBars: effectiveHl,
      rawHalfLifeBars: ar.halfLifeBars,
      targetQuantile: safeQ,
      horizonBars: finiteHorizon.horizonBars,
      horizonRaw: finiteHorizon.horizonRaw,
      zScore: finiteHorizon.zScore,
      finiteRecoveryHorizon: finiteHorizon,
      horizonComparison: comparison,
      bandLower: deltaBand?.long?.low ?? null,
      bandCost: deltaBand?.long?.cost ?? null,
      bandUpper: deltaBand?.long?.high ?? null,
      valueAtMark,
      wave: deltaBand?.wave ?? null,
      curvature: bleed?.curvature ?? null,
      bleedPerBar: bleed?.bleedPerBar ?? null,
      effectiveBleedPerBar: bleed?.effectiveBleedPerBar ?? null,
      hysteresisBuffer: bleed?.hysteresisBuffer ?? null,
      ladder,
      lpMode: lpState.mode,
      nextStrategyId: lpState.nextStrategyId,
      carryToBleedRatio: lpState.carryToBleedRatio,
      netCarryPerBar: lpState.netCarryPerBar,
      anchorsConverged: lpState.anchorsConverged,
    }
  }

  return { status: 'ready', annualBars, interval: resolvedInterval, frames }
}

function evaluateCausalAr1(count, sumXY, sumX2) {
  if (count < 5) {
    return { arCoefficient: null, halfLifeBars: null, isMonotonicDecay: false, decayMode: 'warming-up' }
  }
  const rho = sumX2 > 0 ? sumXY / sumX2 : 0
  const absRho = Math.abs(rho)
  const isMeanReverting = absRho < 1
  const halfLifeBars = absRho === 0 ? 0 : isMeanReverting ? Math.log(2) / -Math.log(absRho) : null
  const decayMode = !isMeanReverting
    ? 'non-stationary'
    : absRho === 0
      ? 'immediate'
      : rho < 0
        ? 'oscillating-decay'
        : 'monotonic-decay'
  return {
    arCoefficient: rho,
    halfLifeBars,
    isMonotonicDecay: decayMode === 'monotonic-decay',
    decayMode,
  }
}

function resolveCausalFiniteHorizon({
  close,
  anchorPrice,
  recoveryFraction,
  halfLifeBars,
  annualVol,
  annualBars,
  costDistance,
}) {
  const side = close > anchorPrice ? 'short' : 'long'
  if (close !== anchorPrice) {
    const res = deriveFiniteQuantileHorizon({
      entryPrice: close,
      anchorPrice,
      recoveryFraction,
      halfLifeBars,
      side,
      annualVol,
      barsPerYear: annualBars,
    })
    if (res?.eligible) return res
  }
  const core = computeFiniteHorizonCore({ halfLifeBars, recoveryFraction })
  const horizonBars = core.horizonBars ?? Math.max(1, Math.ceil(halfLifeBars))
  const volZ = computePeriodVolatilityZ({ costDistance, annualVol, horizonBars, barsPerYear: annualBars })
  return {
    status: core.eligible ? 'eligible' : 'fallback',
    eligible: Boolean(core.eligible),
    side,
    entryPrice: close,
    anchorPrice,
    targetPrice: anchorPrice,
    recoveryFraction,
    halfLifeBars,
    horizonRaw: core.horizonRaw ?? horizonBars,
    horizonBars,
    zScore: volZ?.zScore ?? 0,
    periodVol: volZ?.periodVol ?? null,
    barsPerYear: annualBars,
  }
}

function buildClampedDeltaBand({ anchorPrice, horizonBars, annualVol, annualBars }) {
  const tau = horizonBars / (annualBars * 2 * Math.PI)
  const timeScale = Math.sqrt(tau)
  const safeIv = timeScale > 0 && annualVol * timeScale > MAX_PLAYBACK_WAVE ? MAX_PLAYBACK_WAVE / timeScale : annualVol
  return getDeltaBands({
    entryPrice: anchorPrice,
    horizonBars,
    iv: safeIv,
    deltaSlope: 0.5,
    barsPerYear: annualBars,
  })
}

function buildCausalLadderSnapshot({
  close,
  deltaBand,
  targetPrice,
  horizonBars,
  causalState,
  feeRate,
  fundingCrowding,
}) {
  const bandLow = deltaBand?.long?.low
  if (!positive(bandLow)) return { status: 'unavailable', rungs: [], feeBarrier: null, constantRiskWeight: 0 }
  const upperStart = close
  const candidateFloor = bandLow < upperStart ? bandLow : upperStart * 0.96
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
  const baseRungs = deriveSqrtPriceLadderRungs({ signalClose: upperStart, floorPrice: effectiveFloor, side: 'buy' })
  if (!baseRungs.length) return { status: 'unavailable', rungs: [], feeBarrier: null, constantRiskWeight: 0 }
  const { rungs, skewFraction } = resolveCrowdingSkewedRungs({
    rungs: baseRungs,
    markPrice: upperStart,
    stopPrice,
    side: 'buy',
    fundingCrowding,
  })
  const weightedEntry = rungs.reduce((s, r) => s + r.limitPrice * r.weight, 0)
  const resolvedTarget = Math.max(positive(targetPrice) ?? close * 1.02, deltaBand?.long?.high ?? close * 1.02)
  const feeBarrier = evaluateFeeBarrier({
    expectedEntryPrice: weightedEntry,
    targetPrice: resolvedTarget,
    stopPrice,
    side: 'buy',
    roundtripFeeRate: feeRate,
  })
  const constantRiskWeight = computeConstantRiskWeight({ entryPrice: weightedEntry, stopPrice })
  const discreteHorizon = Math.max(1, Math.min(PASSAGE_MAX_SESSIONS, Math.ceil(horizonBars || 8)))
  const ready = causalState?.status === 'ready' && positive(causalState?.markPrice) !== null

  const evaluatedRungs = rungs.map((rung) => {
    if (!ready) {
      return { ...rung, passageStatus: 'warming-up', fillBeforeTargetProb: null, targetBeforeFillProb: null }
    }
    const spot = causalState.markPrice
    if (rung.limitPrice >= spot * (1 - 1e-9)) {
      return { ...rung, passageStatus: 'ready', fillBeforeTargetProb: 1, targetBeforeFillProb: 0 }
    }
    if (spot < resolvedTarget) {
      const fp = solveFirstPassage({
        state: causalState,
        lowerPrice: rung.limitPrice,
        upperPrice: resolvedTarget,
        horizonSessions: discreteHorizon,
        gridSize: PASSAGE_GRID_SIZE,
        maxSessions: PASSAGE_MAX_SESSIONS,
      })
      if (fp.status === 'ready') {
        return {
          ...rung,
          passageStatus: 'ready',
          fillBeforeTargetProb: fp.lowerProbability,
          targetBeforeFillProb: fp.upperProbability,
          neitherProb: fp.survivalProbability,
        }
      }
    }
    return { ...rung, passageStatus: 'unavailable', fillBeforeTargetProb: null, targetBeforeFillProb: null }
  })

  return {
    status: ready ? 'ready' : 'warming-up',
    rungs: evaluatedRungs,
    stopPrice,
    targetPrice: resolvedTarget,
    feeBarrier,
    constantRiskWeight,
    skewFraction,
  }
}

function resolvePerBarFunding({ fundingRate, perpTwap, spotTwap, annualBars }) {
  const periodsPerYear = (annualBars / 365) * 3
  const barsPer8h = periodsPerYear > 0 ? Math.max(1, annualBars / periodsPerYear) : 1
  if (Number.isFinite(fundingRate)) return fundingRate / barsPer8h
  if (positive(perpTwap) && positive(spotTwap)) return (perpTwap / spotTwap - 1) / barsPer8h
  return 0
}

function resolveFundingCrowding({ fundingRate, perpTwap, spotTwap }) {
  if (Number.isFinite(fundingRate)) return fundingRate
  if (positive(perpTwap) && positive(spotTwap)) return perpTwap / spotTwap - 1
  return 0
}

function positive(v) {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}
