import { computeStambaughKendallBias } from '../formulas/orthogonalMeanReversion.js'
import { solveOuBarrierPassage } from '../formulas/ouBarrierPassage.js'
import {
  computeFiniteHorizonCore,
  computePeriodVolatilityZ,
  deriveFiniteQuantileHorizon,
} from '../formulas/recoveryHorizonAudit.js'
import { optimizeConditionalLadderWeights } from '../strategy-planning/conditionalLadderOptimizer.js'
import {
  clampStopPrice,
  computeConstantRiskWeight,
  deriveSqrtPriceLadderRungs,
  evaluateFeeBarrier,
  resolveCrowdingSkewedRungs,
} from '../strategy-planning/makerLadderRules.js'

const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)

export function createOnlineOrthogonalMrTracker() {
  return {
    validObsCount: 0,
    prevValid: false,
    prevP: 0,
    prevA: 0,
    lastValidDev: 0,
    T: 0,
    meanX: 0,
    meanYP: 0,
    meanYA: 0,
    sxx: 0,
    sxP: 0,
    sxA: 0,
    sPP: 0,
    sAA: 0,
    sPA: 0,
  }
}

function invalidMr(regime, st, extras = {}) {
  return {
    valid: false,
    regime,
    kappaP: null,
    kappaPAdj: null,
    kappaA: null,
    muP: null,
    muA: null,
    rhoPAdj: null,
    rhoState: null,
    stambaughGamma: null,
    halfLifeBars: null,
    rSquaredP: null,
    tStatP: null,
    anchorCollapseDetected: false,
    sampleSize: st.validObsCount,
    transitionCount: st.T,
    ...extras,
  }
}

export function stepOnlineOrthogonalMr(st, price, anchor, minSamples = 12, minTStat = 2.5) {
  const curValid = Number.isFinite(price) && price > 0 && Number.isFinite(anchor) && anchor > 0
  if (curValid) {
    st.validObsCount += 1
    st.lastValidDev = Math.log(price / anchor)
    if (st.prevValid) {
      const x = Math.log(st.prevP / st.prevA)
      const yP = Math.log(price / st.prevP)
      const yA = Math.log(anchor / st.prevA)
      st.T += 1
      const invT = 1 / st.T
      const dx = x - st.meanX
      const dyP = yP - st.meanYP
      const dyA = yA - st.meanYA
      st.meanX += dx * invT
      st.meanYP += dyP * invT
      st.meanYA += dyA * invT
      const postDyA = yA - st.meanYA
      st.sxx += dx * (x - st.meanX)
      st.sxP += dx * (yP - st.meanYP)
      st.sxA += dx * postDyA
      st.sPP += dyP * (yP - st.meanYP)
      st.sAA += dyA * postDyA
      st.sPA += dyP * postDyA
    }
    st.prevP = price
    st.prevA = anchor
  }
  st.prevValid = curValid

  const T = st.T
  if (st.validObsCount < minSamples || T < 5) return invalidMr('insufficient-history', st)
  const refDev = Math.abs(st.lastValidDev) > 1e-12 ? st.lastValidDev : st.meanX
  if (st.sxx <= 1e-18) {
    const collapse = (refDev < 0 && st.meanYA < 0) || (refDev > 0 && st.meanYA > 0)
    return invalidMr(collapse ? 'anchor-collapse' : 'non-stationary', st, {
      kappaP: 0,
      kappaPAdj: 0,
      kappaA: 0,
      muP: st.meanYP,
      muA: st.meanYA,
      rhoPAdj: 1,
      rhoState: 1,
      stambaughGamma: 0,
      rSquaredP: 0,
      tStatP: 0,
      anchorCollapseDetected: collapse,
    })
  }
  const kappaP = -st.sxP / st.sxx
  const muP = st.meanYP + kappaP * st.meanX
  const kappaA = st.sxA / st.sxx
  const muA = st.meanYA - kappaA * st.meanX
  const rSquaredP = st.sPP > 1e-18 ? Math.max(0, Math.min(1, (st.sxP * st.sxP) / (st.sxx * st.sPP))) : 0
  const sseP = Math.max(0, st.sPP - (st.sxP * st.sxP) / st.sxx)
  const sseA = Math.max(0, st.sAA - (st.sxA * st.sxA) / st.sxx)
  const ssePA = st.sPA - (st.sxP * st.sxA) / st.sxx
  const tStatP = T > 2 && sseP > 1e-18 ? kappaP / Math.sqrt(sseP / ((T - 2) * st.sxx)) : kappaP > 0 ? Infinity : 0
  const { kappaPAdj, rhoState, stambaughGamma } = computeStambaughKendallBias({
    kappaP,
    kappaA,
    sseP,
    sseA,
    ssePA,
    sxx: st.sxx,
    T,
  })
  const rhoPAdj = Math.exp(-kappaPAdj)
  const baseStats = { kappaP, kappaPAdj, kappaA, muP, muA, rhoPAdj, rhoState, stambaughGamma, rSquaredP, tStatP }

  if (kappaP >= 1 || kappaPAdj >= 1) return invalidMr('oscillating', st, baseStats)
  const sigmaX = Math.sqrt(st.sxx / T)
  const sameDir = (refDev < 0 && muA < 0) || (refDev > 0 && muA > 0)
  const collapse = Boolean(
    sameDir && (kappaPAdj <= 0 || Math.abs(muA) >= kappaPAdj * Math.max(Math.abs(refDev), sigmaX, 1e-6)),
  )
  if (collapse) return invalidMr('anchor-collapse', st, { ...baseStats, anchorCollapseDetected: true })
  if (!(kappaPAdj > 0) || !(tStatP >= minTStat)) return invalidMr('non-stationary', st, baseStats)
  return {
    valid: true,
    regime: 'monotonic-decay',
    ...baseStats,
    halfLifeBars: Math.log(2) / kappaPAdj,
    anchorCollapseDetected: false,
    sampleSize: st.validObsCount,
    transitionCount: T,
  }
}

export function resolveCausalFiniteHorizon({
  close,
  anchorPrice,
  recoveryFraction,
  halfLifeBars,
  annualVol,
  annualBars,
  costDistance,
  side,
}) {
  const horizonSide = side === 'sell' ? 'short' : close > anchorPrice ? 'short' : 'long'
  if (close !== anchorPrice) {
    const res = deriveFiniteQuantileHorizon({
      entryPrice: close,
      anchorPrice,
      recoveryFraction,
      halfLifeBars,
      side: horizonSide,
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
    side: horizonSide,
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

export function buildCausalLadderSnapshot({
  close,
  side,
  anchorPrice,
  deltaBand,
  targetPrice,
  annualVol,
  sigmaYzBar,
  annualBars,
  kappaP,
  muA,
  feeRate,
  slippageRate,
  fundingCrowding,
}) {
  const isSell = side === 'sell'
  const bandLow = deltaBand?.long?.low
  const bandHigh = deltaBand?.long?.high
  if (!pos(bandLow) || !pos(bandHigh)) {
    return {
      status: 'unavailable',
      side,
      rungs: [],
      feeBarrier: null,
      constantRiskWeight: 0,
      allBlocked: true,
      fallbackMode: 'blocked',
      ouPassage: null,
    }
  }

  let stopPrice
  let baseRungs
  let resolvedTarget
  if (!isSell) {
    const candidateFloor = bandLow < close ? bandLow : close * 0.96
    stopPrice = clampStopPrice({
      side: 'buy',
      entryPrice: close,
      candidateStop: candidateFloor * 0.99,
      maxRiskDistance: 0.12,
      minStopBuffer: 0.002,
    })
    const minFloorAboveStop =
      stopPrice * 1.005 < close * 0.996 ? stopPrice * 1.005 : stopPrice + (close - stopPrice) * 0.05
    const effectiveFloor = Math.min(close * 0.999, Math.max(candidateFloor, minFloorAboveStop))
    baseRungs = deriveSqrtPriceLadderRungs({ signalClose: close, floorPrice: effectiveFloor, side: 'buy' })
    resolvedTarget = Math.max(pos(targetPrice) ?? close * 1.02, bandHigh)
  } else {
    const candidateCeiling = bandHigh > close ? bandHigh : close * 1.04
    stopPrice = clampStopPrice({
      side: 'sell',
      entryPrice: close,
      candidateStop: candidateCeiling * 1.01,
      maxRiskDistance: 0.12,
      minStopBuffer: 0.002,
    })
    const maxCeilBelowStop =
      stopPrice * 0.995 > close * 1.004 ? stopPrice * 0.995 : stopPrice - (stopPrice - close) * 0.05
    const effectiveCeiling = Math.max(close * 1.001, Math.min(candidateCeiling, maxCeilBelowStop))
    baseRungs = deriveSqrtPriceLadderRungs({ signalClose: close, ceilingPrice: effectiveCeiling, side: 'sell' })
    resolvedTarget = Math.min(pos(targetPrice) ?? close * 0.98, bandLow)
  }
  if (!baseRungs.length) {
    return {
      status: 'unavailable',
      side,
      rungs: [],
      feeBarrier: null,
      constantRiskWeight: 0,
      allBlocked: true,
      fallbackMode: 'blocked',
      ouPassage: null,
    }
  }

  const { rungs: skewedRungs, skewFraction } = resolveCrowdingSkewedRungs({
    rungs: baseRungs,
    markPrice: close,
    stopPrice,
    side,
    fundingCrowding,
  })
  const opt = optimizeConditionalLadderWeights({
    side,
    spotPrice: close,
    rungs: skewedRungs,
    targetPrice: resolvedTarget,
    stopPrice,
    anchorPrice,
    kappaP,
    muA,
    sigmaAnnual: annualVol,
    barsPerYear: annualBars,
    fundingRate: fundingCrowding,
    feeRate,
    slippageRate,
  })

  const evaluatedRungs = skewedRungs.map((rung, idx) => {
    const m = opt.rungMetrics[idx]
    return {
      ...rung,
      side,
      weight: m?.weight ?? 0,
      makerWeight: m?.weight ?? 0,
      fillProb: m?.fillProb ?? 0,
      fillBeforeTargetProb: m?.fillProb ?? 0,
      conditionalWinProb: m?.conditionalWinProb ?? 0,
      netMarginalExpectation: m?.netMarginalExpectation ?? 0,
      blocked: Boolean(m?.blocked),
      passageStatus: 'ready',
    }
  })

  const activeWeightSum = evaluatedRungs.reduce((s, r) => s + r.weight, 0)
  const weightedEntry =
    activeWeightSum > 0
      ? evaluatedRungs.reduce((s, r) => s + r.limitPrice * r.weight, 0) / activeWeightSum
      : evaluatedRungs.reduce((s, r) => s + r.limitPrice, 0) / evaluatedRungs.length
  const feeBarrier = evaluateFeeBarrier({
    expectedEntryPrice: weightedEntry,
    targetPrice: resolvedTarget,
    stopPrice,
    side,
    roundtripFeeRate: feeRate,
  })
  const constantRiskWeight = opt.allBlocked
    ? 0
    : computeConstantRiskWeight({ entryPrice: weightedEntry, stopPrice, sigmaYzBar, slippageRate })
  const ouPassage = solveOuBarrierPassage({
    spotPrice: close,
    anchorPrice,
    stopPrice,
    targetPrice: resolvedTarget,
    side,
    kappaP,
    muA,
    sigmaAnnual: annualVol,
    barsPerYear: annualBars,
    gridSize: 80,
  })

  return {
    status: opt.allBlocked ? 'blocked' : 'ready',
    side,
    rungs: evaluatedRungs,
    weights: opt.weights,
    normalizedWeights: opt.normalizedWeights,
    allBlocked: opt.allBlocked,
    fallbackMode: opt.fallbackMode,
    stopPrice,
    targetPrice: resolvedTarget,
    feeBarrier,
    constantRiskWeight,
    skewFraction,
    ouPassage,
  }
}

export function resolvePerBarFunding({ fundingRate, perpTwap, spotTwap, annualBars }) {
  const barHours = annualBars > 0 ? 8760 / annualBars : 0.25
  const periodsPerBar = barHours / 8
  if (Number.isFinite(fundingRate)) return fundingRate * periodsPerBar
  if (pos(perpTwap) && pos(spotTwap)) return (perpTwap / spotTwap - 1) * periodsPerBar
  return 0
}

export function resolveFundingCrowding({ fundingRate, perpTwap, spotTwap }) {
  if (Number.isFinite(fundingRate)) return fundingRate
  if (pos(perpTwap) && pos(spotTwap)) return perpTwap / spotTwap - 1
  return 0
}
