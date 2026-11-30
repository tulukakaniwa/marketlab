import { inferLadderOuParams, optimizeConditionalLadderWeights } from './conditionalLadderOptimizer.js'
import {
  checkDirectionalExit,
  checkSpotExit,
  finalizeDirectionalTrade,
  finalizeSpotTrade,
  openTrendAtOpen,
  resolveLiveTrailingStop,
} from './directionalTradeExecution.js'
import {
  DEFAULT_GAP_FLOOR_K,
  DEFAULT_LADDER_RUNG_COUNT,
  DEFAULT_MAKER_RISK_BUDGET,
  DEFAULT_QUEUE_PHI0,
  FEE_BARRIER_MULTIPLIER,
  MAKER_FEE_DISCOUNT_FACTOR,
  MIN_REWARD_RISK_RATIO,
  clampStopPrice,
  computeConstantRiskWeight,
  computeQueuePenetrationFill,
  deriveSqrtPriceLadderRungs,
  evaluateFeeBarrier,
  interpolateSqrtRungs,
  resolveCrowdingSkewedRungs,
  resolveRungFirstPassage,
} from './makerLadderRules.js'

export {
  DEFAULT_GAP_FLOOR_K,
  DEFAULT_LADDER_RUNG_COUNT,
  DEFAULT_QUEUE_PHI0,
  FEE_BARRIER_MULTIPLIER,
  MAKER_FEE_DISCOUNT_FACTOR,
  MIN_REWARD_RISK_RATIO,
  checkDirectionalExit,
  checkSpotExit,
  clampStopPrice,
  computeConstantRiskWeight,
  computeQueuePenetrationFill,
  deriveSqrtPriceLadderRungs,
  evaluateFeeBarrier,
  finalizeDirectionalTrade,
  finalizeSpotTrade,
  interpolateSqrtRungs,
  openTrendAtOpen,
  optimizeConditionalLadderWeights,
  resolveLiveTrailingStop,
}

const DEFAULT_RISK_BUDGET = DEFAULT_MAKER_RISK_BUDGET

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Evaluate a full sqrt(P) Maker limit-order ladder with path-conditioned optimal weights,
 * fee barrier, gap-floored constant-risk weight, Maker fee discount, and OU barrier fill probs.
 */
export function evaluateSqrtMakerLadder({
  signalClose,
  startPrice = null,
  endPrice = null,
  floorPrice = null,
  ceilingPrice = null,
  deltaLow = null,
  deltaHigh = null,
  minStepBps = 0,
  side = 'buy',
  targetPrice = null,
  stopPrice = null,
  anchorPrice = null,
  maxRiskDistance = 0.12,
  roundtripFeeRate = 0.001,
  makerFeeRate = null,
  makerFeeFactor = MAKER_FEE_DISCOUNT_FACTOR,
  riskBudget = DEFAULT_RISK_BUDGET,
  causalState = null,
  horizonSessions = null,
  fundingCrowding = null,
  fundingRate = null,
  crowdingScale = 0.001,
  maxCrowdingSkew = 0.5,
  sigmaAnnual = null,
  sigmaYzBar = null,
  barsPerYear = null,
  kappaP = null,
  muA = null,
  slippageRate = 0,
  toxicThreshold = 0.0005,
} = {}) {
  const safeSide = side === 'sell' ? 'sell' : 'buy'
  const resolvedFloor = positive(floorPrice) ?? positive(deltaLow) ?? positive(stopPrice)
  const resolvedCeiling = positive(ceilingPrice) ?? positive(deltaHigh) ?? positive(stopPrice)
  const baseRungs = deriveSqrtPriceLadderRungs({
    startPrice,
    endPrice,
    signalClose,
    floorPrice: resolvedFloor,
    ceilingPrice: resolvedCeiling,
    deltaLow,
    deltaHigh,
    minStepBps,
    side: safeSide,
  })
  if (!baseRungs.length) {
    return { status: 'invalid-input', rungs: [], feeBarrier: null, passed: false, executionAuthority: 'none' }
  }
  const baseWeightedEntry = baseRungs.reduce((sum, rung) => sum + rung.limitPrice * rung.weight, 0)
  const clampedStop = clampStopPrice({
    side: safeSide,
    entryPrice: baseWeightedEntry,
    candidateStop: positive(stopPrice) ?? (safeSide === 'sell' ? resolvedCeiling : resolvedFloor),
    maxRiskDistance,
  })
  const resolvedFunding = Number.isFinite(fundingRate)
    ? fundingRate
    : Number.isFinite(fundingCrowding)
      ? fundingCrowding
      : 0
  const { rungs: skewedRungs, skewFraction } = resolveCrowdingSkewedRungs({
    rungs: baseRungs,
    markPrice: positive(signalClose) ?? baseRungs[0].limitPrice,
    stopPrice: clampedStop,
    side: safeSide,
    fundingCrowding: fundingCrowding ?? fundingRate ?? null,
    crowdingScale,
    maxSkew: maxCrowdingSkew,
  })

  const spot = positive(signalClose) ?? skewedRungs[0].limitPrice
  const ouCfg = inferLadderOuParams({ causalState, sigmaAnnual, barsPerYear, anchorPrice, kappaP, muA, targetPrice })
  const effSigmaYzBar = positive(sigmaYzBar) ?? ouCfg.sigmaYzBar
  const optimization = positive(targetPrice)
    ? optimizeConditionalLadderWeights({
        side: safeSide,
        spotPrice: spot,
        rungs: skewedRungs,
        targetPrice,
        stopPrice: clampedStop,
        anchorPrice: ouCfg.anchorPrice,
        kappaP: ouCfg.kappaP,
        muA: ouCfg.muA,
        sigmaAnnual: ouCfg.sigmaAnnual,
        barsPerYear: ouCfg.barsPerYear,
        fundingRate: resolvedFunding,
        feeRate: roundtripFeeRate,
        slippageRate,
        toxicThreshold,
      })
    : null

  const rungs = skewedRungs.map((rung, idx) => ({
    ...rung,
    weight: optimization ? optimization.weights[idx] : rung.weight,
    conditionalWinProb: optimization?.rungMetrics?.[idx]?.conditionalWinProb ?? null,
    netMarginalExpectation: optimization?.rungMetrics?.[idx]?.netMarginalExpectation ?? null,
    blocked: optimization?.rungMetrics?.[idx]?.blocked ?? false,
  }))
  const activeWeightSum = rungs.reduce((sum, rung) => sum + rung.weight, 0)
  const weightedLimitEntry =
    activeWeightSum > 0
      ? rungs.reduce((sum, rung) => sum + rung.limitPrice * rung.weight, 0) / activeWeightSum
      : baseWeightedEntry
  const resolvedMakerFeeFactor =
    Number.isFinite(makerFeeFactor) && makerFeeFactor >= 0 ? makerFeeFactor : MAKER_FEE_DISCOUNT_FACTOR
  const effectiveMakerFeeRate =
    Number.isFinite(makerFeeRate) && makerFeeRate >= 0 ? makerFeeRate : roundtripFeeRate * resolvedMakerFeeFactor
  const feeBarrier = positive(targetPrice)
    ? evaluateFeeBarrier({
        expectedEntryPrice: weightedLimitEntry,
        targetPrice,
        stopPrice: clampedStop,
        side: safeSide,
        roundtripFeeRate,
      })
    : null
  const constantRiskWeight = computeConstantRiskWeight({
    riskBudget,
    entryPrice: weightedLimitEntry,
    stopPrice: clampedStop,
    sigmaYzBar: effSigmaYzBar,
    slippageRate,
  })

  const evaluatedRungs = rungs.map((rung) => {
    const rungFeeBarrier = positive(targetPrice)
      ? evaluateFeeBarrier({
          expectedEntryPrice: rung.limitPrice,
          targetPrice,
          stopPrice: clampedStop,
          side: safeSide,
          roundtripFeeRate,
        })
      : null
    const passage = resolveRungFirstPassage({
      rung,
      side: safeSide,
      causalState,
      horizonSessions,
      targetPrice,
      ouParams: {
        spotPrice: spot,
        anchorPrice: ouCfg.anchorPrice,
        kappaP: ouCfg.kappaP,
        muA: ouCfg.muA,
        sigmaAnnual: ouCfg.sigmaAnnual,
        barsPerYear: ouCfg.barsPerYear,
      },
    })
    return { ...rung, makerFeeRate: effectiveMakerFeeRate, feeBarrier: rungFeeBarrier, ...passage }
  })

  const readyRungs = evaluatedRungs.filter((rung) => Number.isFinite(rung.fillBeforeTargetProb))
  const expectedFillShare = readyRungs.length
    ? readyRungs.reduce((sum, rung) => sum + rung.weight * rung.fillBeforeTargetProb, 0)
    : null
  const probWeightedDenom = readyRungs.reduce((sum, rung) => sum + rung.weight * rung.fillBeforeTargetProb, 0)
  const probabilityWeightedEntryPrice =
    probWeightedDenom > 0
      ? readyRungs.reduce((sum, rung) => sum + rung.weight * rung.fillBeforeTargetProb * rung.limitPrice, 0) /
        probWeightedDenom
      : null
  const expectedGrossReturn =
    positive(targetPrice) && weightedLimitEntry > 0
      ? safeSide === 'buy'
        ? (targetPrice - weightedLimitEntry) / weightedLimitEntry
        : (weightedLimitEntry - targetPrice) / weightedLimitEntry
      : null
  const expectedNetReturn = expectedGrossReturn !== null ? expectedGrossReturn - effectiveMakerFeeRate : null

  return {
    status: readyRungs.length ? 'ready' : 'geometry-only',
    side: safeSide,
    rungs: evaluatedRungs,
    weightedLimitEntry,
    clampedStop,
    roundtripFeeRate,
    makerFeeRate: effectiveMakerFeeRate,
    makerFeeFactor: resolvedMakerFeeFactor,
    constantRiskWeight,
    feeBarrier,
    passed: (feeBarrier ? feeBarrier.passed : true) && !optimization?.allBlocked,
    allBlocked: optimization?.allBlocked ?? false,
    fallbackMode: optimization?.fallbackMode ?? 'conditional-ladder',
    expectedFillShare,
    probabilityWeightedEntryPrice,
    expectedGrossReturn,
    expectedNetReturn,
    fundingCrowdingSkewFraction: skewFraction,
    executionAuthority: 'none',
  }
}

/**
 * Bidirectional causal next-bar Maker limit-ladder entry on bar t+1:
 * Uses conditional ladder weights and penetration-depth queue fill (phi0 = 0.20 -> 1.0).
 */
export function resolveMakerLadderEntry({
  signal,
  row,
  index,
  feeRate,
  makerFeeRate = null,
  makerFeeFactor = MAKER_FEE_DISCOUNT_FACTOR,
  riskBudget = DEFAULT_RISK_BUDGET,
  minRewardRiskRatio = MIN_REWARD_RISK_RATIO,
  minFeeMultiplier = FEE_BARRIER_MULTIPLIER,
  minStepBps = 0,
  fundingCrowding = null,
  crowdingScale = 0.001,
  maxCrowdingSkew = 0.5,
  atrWick = null,
  phi0 = DEFAULT_QUEUE_PHI0,
  sigmaYzBar = null,
  slippageRate = 0,
} = {}) {
  if (!signal || (signal.side !== 'buy' && signal.side !== 'sell') || !row) return null
  const safeSide = signal.side
  const signalClose = positive(signal.signalClose)
  if (!signalClose) return null

  const effectiveStop = positive(signal.maxRiskDistance)
    ? clampStopPrice({
        side: safeSide,
        entryPrice: signalClose,
        candidateStop: signal.stopPrice,
        maxRiskDistance: signal.maxRiskDistance,
      })
    : positive(signal.stopPrice)
  const validStop =
    safeSide === 'buy' ? effectiveStop && effectiveStop < signalClose : effectiveStop && effectiveStop > signalClose
  if (!validStop) return null
  if (safeSide === 'buy' ? row.low <= effectiveStop : row.high >= effectiveStop) return null

  let baseRungs
  if (Array.isArray(signal.rungs) && signal.rungs.length > 0) {
    baseRungs = signal.rungs.map((r, idx) => ({
      level: r.level ?? idx + 1,
      limitPrice: r.limitPrice,
      weight: Number.isFinite(r.weight) ? r.weight : 1 / signal.rungs.length,
    }))
  } else if (safeSide === 'buy') {
    const rawFloor = positive(signal.floorPrice) ?? positive(signal.deltaLow) ?? effectiveStop
    baseRungs = deriveSqrtPriceLadderRungs({
      signalClose,
      floorPrice: Math.max(effectiveStop, Math.min(rawFloor, signalClose * (1 - 1e-6))),
      minStepBps: positive(signal.minStepBps) ?? minStepBps,
      side: 'buy',
    })
  } else {
    const rawCeiling = positive(signal.ceilingPrice) ?? positive(signal.deltaHigh) ?? effectiveStop
    baseRungs = deriveSqrtPriceLadderRungs({
      signalClose,
      ceilingPrice: Math.min(effectiveStop, Math.max(rawCeiling, signalClose * (1 + 1e-6))),
      minStepBps: positive(signal.minStepBps) ?? minStepBps,
      side: 'sell',
    })
  }
  if (!baseRungs.length) return null

  const resolvedFunding = fundingCrowding ?? signal.fundingCrowding ?? signal.fundingRate ?? null
  const { rungs: skewedRungs, skewFraction } = resolveCrowdingSkewedRungs({
    rungs: baseRungs,
    markPrice: signalClose,
    stopPrice: effectiveStop,
    side: safeSide,
    fundingCrowding: resolvedFunding,
    crowdingScale,
    maxSkew: maxCrowdingSkew,
  })
  const roundtripFeeRate = positive(signal.roundtripFeeRate) ?? (Number.isFinite(feeRate) && feeRate >= 0 ? feeRate : 0)
  const ouCfg = inferLadderOuParams({ signal, targetPrice: signal.targetPrice })
  const hasExplicitWeights = Array.isArray(signal.rungs) && signal.rungs.some((r) => r.blocked !== undefined)

  let rungs = skewedRungs
  if (!hasExplicitWeights && positive(signal.targetPrice)) {
    const opt = optimizeConditionalLadderWeights({
      side: safeSide,
      spotPrice: signalClose,
      rungs: skewedRungs,
      targetPrice: signal.targetPrice,
      stopPrice: effectiveStop,
      anchorPrice: ouCfg.anchorPrice,
      kappaP: ouCfg.kappaP,
      muA: ouCfg.muA,
      sigmaAnnual: ouCfg.sigmaAnnual,
      barsPerYear: ouCfg.barsPerYear,
      fundingRate: Number.isFinite(resolvedFunding) ? resolvedFunding : 0,
      feeRate: roundtripFeeRate,
      slippageRate,
    })
    if (opt.allBlocked) return null
    rungs = skewedRungs.map((r, idx) => ({ ...r, weight: opt.weights[idx] }))
  }

  let filledWeight = 0
  let costSum = 0
  const resolvedWick = positive(atrWick) ?? (positive(signal.atr) ? signal.atr * signalClose : null)
  for (const rung of rungs) {
    if (!(rung.weight > 0)) continue
    const fillFrac = computeQueuePenetrationFill({
      side: safeSide,
      limitPrice: rung.limitPrice,
      bar: row,
      atrWick: resolvedWick,
      phi0,
    })
    if (!(fillFrac > 0)) continue
    const fillPx =
      safeSide === 'buy'
        ? Number.isFinite(row.open) && row.open < rung.limitPrice
          ? row.open
          : rung.limitPrice
        : Number.isFinite(row.open) && row.open > rung.limitPrice
          ? row.open
          : rung.limitPrice
    if (positive(signal.targetPrice)) {
      if (
        (safeSide === 'buy' && fillPx >= signal.targetPrice) ||
        (safeSide === 'sell' && fillPx <= signal.targetPrice)
      ) {
        continue
      }
    }
    const rungExecWeight = rung.weight * fillFrac
    filledWeight += rungExecWeight
    costSum += rungExecWeight * fillPx
  }
  if (!(filledWeight > 0)) return null

  const avgEntry = costSum / filledWeight
  const risk = safeSide === 'buy' ? avgEntry - effectiveStop : effectiveStop - avgEntry
  if (!(risk > 0)) return null
  if (positive(signal.targetPrice)) {
    const barrier = evaluateFeeBarrier({
      expectedEntryPrice: avgEntry,
      targetPrice: signal.targetPrice,
      stopPrice: effectiveStop,
      side: safeSide,
      roundtripFeeRate,
      minFeeMultiplier,
      minRewardRiskRatio,
    })
    if (!barrier.passed) return null
  }

  const resolvedFactor =
    Number.isFinite(makerFeeFactor) && makerFeeFactor >= 0 ? makerFeeFactor : MAKER_FEE_DISCOUNT_FACTOR
  const resolvedMakerFee =
    Number.isFinite(makerFeeRate) && makerFeeRate >= 0
      ? makerFeeRate
      : Number.isFinite(signal.makerFeeRate) && signal.makerFeeRate >= 0
        ? signal.makerFeeRate
        : roundtripFeeRate * resolvedFactor
  const effSigmaYzBar = positive(sigmaYzBar) ?? positive(signal.sigmaYzBar) ?? positive(signal.atr) ?? 0
  const baseRiskWeight = computeConstantRiskWeight({
    riskBudget,
    entryPrice: avgEntry,
    stopPrice: effectiveStop,
    sigmaYzBar: effSigmaYzBar,
    slippageRate,
  })
  return {
    ...signal,
    side: safeSide,
    legLabel: `${signal.legLabel}(梯队${Math.round(filledWeight * 100)}%)`,
    entryIndex: index,
    entryDate: row.date,
    entryPrice: avgEntry,
    stopPrice: effectiveStop,
    initialStop: effectiveStop,
    ratchetTrigger: signal.ratchetTrigger ?? null,
    displayTarget: positive(signal.displayTarget) ?? positive(signal.targetPrice) ?? null,
    positionWeight: baseRiskWeight * filledWeight,
    filledLadderFraction: filledWeight,
    breakevenLocked: false,
    feeDrag: resolvedMakerFee,
    ...(skewFraction > 0 ? { fundingCrowdingSkewFraction: skewFraction } : {}),
  }
}
