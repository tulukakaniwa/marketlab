import { concentratedLpCurvature, concentratedLpValue } from '../formulas/exactConvexityBleed.js'
import { getExponentialDeltaBands } from '../formulas/exponentialDeltaBands.js'
import { solveOuBarrierPassage } from '../formulas/ouBarrierPassage.js'
import { computeConstantRiskWeight, evaluateFeeBarrier } from '../strategy-planning/makerLadderRules.js'

const H_GRID_STEPS = 17
const P_GRID_STEPS = 33
const SAMPLE_PATH_COUNT = 16
const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89]
const QUANTILE_SPECS = Object.freeze([
  { id: 'q10', label: 'P10', z: -1.2815515655446004 },
  { id: 'q25', label: 'P25', z: -0.6744897501960817 },
  { id: 'q50', label: 'P50', z: 0 },
  { id: 'q75', label: 'P75', z: 0.6744897501960817 },
  { id: 'q90', label: 'P90', z: 1.2815515655446004 },
])

function halton(index, base) {
  let result = 0
  let f = 1 / base
  let i = index
  while (i > 0) {
    result += f * (i % base)
    i = Math.floor(i / base)
    f /= base
  }
  return result
}

// Acklam rational approximation for standard normal quantile Φ^{-1}(u)
function inverseStandardNormal(u) {
  const p = Math.min(1 - 1e-9, Math.max(1e-9, u))
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239,
  ]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968,
    2.938163982698783,
  ]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const pLow = 0.02425
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p))
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    )
  }
  if (p <= 1 - pLow) {
    const q = p - 0.5
    const r = q * q
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    )
  }
  const q = Math.sqrt(-2 * Math.log(1 - p))
  return (
    -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  )
}

function logOuMoments(y0, yAnchor, kappa, muA, sigmaBar, stepBars) {
  if (stepBars <= 0) return { mean: y0, std: 0 }
  if (kappa > 1e-6) {
    const decay = Math.exp(-kappa * stepBars)
    const mean = yAnchor + muA * stepBars + (y0 - yAnchor) * decay
    const variance = sigmaBar * sigmaBar * ((1 - Math.exp(-2 * kappa * stepBars)) / (2 * kappa))
    return { mean, std: Math.sqrt(Math.max(0, variance)) }
  }
  return {
    mean: y0 + muA * stepBars,
    std: sigmaBar * Math.sqrt(stepBars),
  }
}

/**
 * Deterministic antithetic Halton Jump-OU forward trajectory simulator + quantile arcs.
 * Evaluates path-dependent Maker rung fills, Stop/Target wall absorption, and net PnL in bps.
 */
export function simulateForwardBallistics({
  spotPrice,
  anchorPrice,
  stopPrice,
  targetPrice,
  rungs = [],
  side = 'buy',
  kappaP = 0.05,
  muA = 0,
  sigmaAnnual = 0.45,
  barsPerYear = 365,
  horizonBars = 12,
  feeRate = 0.001,
  slippageRate = 0.0002,
  stressJumpSigma = 0,
} = {}) {
  const isSell = side === 'sell'
  const sigmaBar = sigmaAnnual / Math.sqrt(Math.max(1, barsPerYear))
  const safeKappa = Math.max(0, Number.isFinite(kappaP) ? kappaP : 0)
  const safeMuA = Number.isFinite(muA) ? muA : 0
  const steps = Math.max(4, Math.min(36, Math.round(horizonBars)))
  const dt = horizonBars / steps
  const y0 = Math.log(spotPrice)
  const yAnchor = Math.log(anchorPrice)

  const activeRungs = (Array.isArray(rungs) ? rungs : [])
    .map((r, idx) => ({
      rungIndex: idx,
      limitPrice: Number(r.limitPrice ?? r.price),
      weight: Math.max(0, Number(r.weight) || 0),
    }))
    .filter((r) => r.limitPrice > 0 && r.weight > 0)

  const totalActiveWeight = activeRungs.reduce((s, r) => s + r.weight, 0)
  const expectedEntryPrice =
    totalActiveWeight > 1e-9
      ? activeRungs.reduce((s, r) => s + r.limitPrice * r.weight, 0) / totalActiveWeight
      : spotPrice

  const riskWeight = computeConstantRiskWeight({
    entryPrice: expectedEntryPrice,
    stopPrice,
    sigmaYzBar: sigmaBar,
    slippageRate,
  })
  const feeCheck = evaluateFeeBarrier({
    expectedEntryPrice,
    targetPrice,
    stopPrice,
    side,
    roundtripFeeRate: feeRate,
  })
  const ouPassage = solveOuBarrierPassage({
    spotPrice,
    anchorPrice,
    stopPrice,
    targetPrice,
    side,
    kappaP: Math.max(1e-3, safeKappa),
    muA: safeMuA,
    sigmaAnnual,
    barsPerYear,
    gridSize: 120,
  })

  const quantiles = QUANTILE_SPECS.map((q) => {
    const pts = []
    for (let s = 0; s <= steps; s += 1) {
      const tBars = s * dt
      const { mean, std } = logOuMoments(y0, yAnchor, safeKappa, safeMuA, sigmaBar, tBars)
      pts.push({ step: s, tBars, price: Math.exp(mean + q.z * std) })
    }
    return { ...q, points: pts }
  })

  const pairCount = SAMPLE_PATH_COUNT / 2
  const samplePaths = []
  const rungFillCounts = activeRungs.map(() => 0)
  let targetHitCount = 0
  let stopHitCount = 0
  let netBpsSum = 0
  let worstPathBps = 0

  for (let m = 0; m < SAMPLE_PATH_COUNT; m += 1) {
    const pairIdx = Math.floor(m / 2) + 1
    const sign = m % 2 === 0 ? 1 : -1
    let y = y0
    const points = [{ step: 0, tBars: 0, price: spotPrice }]
    const filled = new Set()
    const rungFills = []
    let filledW = 0
    let costNotional = 0
    let outcome = 'horizon-open'
    let hitStep = steps
    let hitPrice = spotPrice

    for (let s = 1; s <= steps; s += 1) {
      const tBars = s * dt
      const basePrime = PRIMES[(s - 1) % PRIMES.length]
      const u = halton(pairIdx * 7 + s * 3, basePrime)
      const z = sign * inverseStandardNormal(u)
      const jumpImpulse =
        s === 1 && Number.isFinite(stressJumpSigma) && stressJumpSigma !== 0
          ? (isSell ? 1 : -1) * Math.abs(stressJumpSigma) * sigmaBar * (0.65 + 0.35 * (pairIdx / pairCount))
          : 0
      const stepMom = logOuMoments(y, yAnchor + safeMuA * (s - 1) * dt, safeKappa, safeMuA, sigmaBar, dt)
      y = stepMom.mean + stepMom.std * z + jumpImpulse
      const p = Math.exp(y)

      // Check Maker rung fills along segment before stop wall
      for (const r of activeRungs) {
        if (filled.has(r.rungIndex)) continue
        const touched = isSell ? p >= r.limitPrice : p <= r.limitPrice
        const beyondStop = isSell ? r.limitPrice >= stopPrice : r.limitPrice <= stopPrice
        if (touched && !beyondStop) {
          filled.add(r.rungIndex)
          rungFillCounts[activeRungs.indexOf(r)] += 1
          filledW += r.weight
          costNotional += r.weight * r.limitPrice
          rungFills.push({ step: s, tBars, price: r.limitPrice, rungIndex: r.rungIndex, weight: r.weight })
        }
      }

      const hitStop = isSell ? p >= stopPrice : p <= stopPrice
      const hitTarget = isSell ? p <= targetPrice : p >= targetPrice

      if (hitStop) {
        outcome = 'stop-hit'
        hitStep = s
        hitPrice = stopPrice
        points.push({ step: s, tBars, price: stopPrice })
        break
      }
      if (hitTarget) {
        outcome = 'target-hit'
        hitStep = s
        hitPrice = targetPrice
        points.push({ step: s, tBars, price: targetPrice })
        break
      }
      hitPrice = p
      points.push({ step: s, tBars, price: p })
    }

    const effWeight = filledW > 0 ? filledW : activeRungs.length === 0 ? 1 : 0
    const avgEntry = filledW > 0 ? costNotional / filledW : spotPrice
    let rawRet = 0
    if (effWeight > 0) {
      const gross = isSell ? (avgEntry - hitPrice) / avgEntry : (hitPrice - avgEntry) / avgEntry
      const slipPenalty = outcome === 'stop-hit' ? slippageRate * 2 : slippageRate * 0.5
      rawRet = effWeight * riskWeight * (gross - feeRate - slipPenalty)
    }
    const netBps = rawRet * 1e4
    netBpsSum += netBps
    if (netBps < worstPathBps) worstPathBps = netBps
    if (outcome === 'target-hit') targetHitCount += 1
    if (outcome === 'stop-hit') stopHitCount += 1

    samplePaths.push({
      id: `path-${m}`,
      points,
      outcome,
      hitStep,
      hitPrice,
      filledWeight: filledW,
      avgEntryPrice: filledW > 0 ? avgEntry : null,
      rungFills,
      netBps,
    })
  }

  const roundtripFriction = feeRate + slippageRate
  const breakevenPrice = isSell
    ? expectedEntryPrice * (1 - roundtripFriction)
    : expectedEntryPrice * (1 + roundtripFriction)

  return {
    side,
    spotPrice,
    anchorPrice,
    stopPrice,
    targetPrice,
    expectedEntryPrice,
    breakevenPrice,
    constantRiskWeight: riskWeight,
    feeBarrierPassed: feeCheck.passed,
    rewardRiskRatio: feeCheck.rewardRiskRatio,
    activeRungCount: activeRungs.length,
    totalActiveWeight,
    ouTargetProb: ouPassage?.valid ? ouPassage.uTargetProb : targetHitCount / SAMPLE_PATH_COUNT,
    ouStopProb: ouPassage?.valid ? ouPassage.stopProb : stopHitCount / SAMPLE_PATH_COUNT,
    ouExpectedBars: ouPassage?.valid ? ouPassage.expectedBars : horizonBars * 0.65,
    sampleTargetHitRate: targetHitCount / SAMPLE_PATH_COUNT,
    sampleStopHitRate: stopHitCount / SAMPLE_PATH_COUNT,
    expectedNetBps: netBpsSum / SAMPLE_PATH_COUNT,
    worstPathBps,
    rungFillRates: activeRungs.map((r, i) => ({
      rungIndex: r.rungIndex,
      limitPrice: r.limitPrice,
      weight: r.weight,
      fillRate: rungFillCounts[i] / SAMPLE_PATH_COUNT,
    })),
    quantiles,
    samplePaths,
  }
}

/**
 * Primary 3D Tactical Scene: Fortification Walls + Maker Ladder Baffles + Forward Ballistics Terrain.
 */
export function buildTacticalBallisticsSurface({
  frame,
  annualBars,
  effectiveIv,
  effectiveSlope,
  effectiveHorizon,
  safeArb = 0,
  safeFee = 0.001,
  safeSlip = 0.0002,
  stressJumpSigma = 0,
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

  const isSell = side === 'sell'
  const stopPrice = sqrtLinearization.stopPrice
  const targetPrice = sqrtLinearization.targetPrice
  const ballistics = simulateForwardBallistics({
    spotPrice: frame.markPrice,
    anchorPrice: frame.anchorPrice,
    stopPrice,
    targetPrice,
    rungs: sqrtLinearization.rungs,
    side,
    kappaP: Math.max(0, Number(frame.kappaPAdj) || 0.05),
    muA: Number(frame.muA) || 0,
    sigmaAnnual: effectiveIv,
    barsPerYear: annualBars,
    horizonBars: effectiveHorizon,
    feeRate: safeFee,
    slippageRate: safeSlip,
    stressJumpSigma,
  })

  const loBound = Math.min(stopPrice, targetPrice, deltaBand.long.low) * 0.96
  const hiBound = Math.max(stopPrice, targetPrice, deltaBand.long.high) * 1.04
  const sqrtLow = Math.sqrt(loBound)
  const sqrtHigh = Math.sqrt(hiBound)
  const sqrtSpan = Math.max(1e-12, sqrtHigh - sqrtLow)
  const priceAxis = Array.from(
    { length: P_GRID_STEPS },
    (_, i) => loBound + ((hiBound - loBound) * i) / (P_GRID_STEPS - 1),
  )
  const horizonAxis = Array.from({ length: H_GRID_STEPS }, (_, h) =>
    Math.max(1, Math.round((effectiveHorizon * (h + 1)) / H_GRID_STEPS)),
  )

  const entryRef = ballistics.expectedEntryPrice
  const deadbandHalf = safeFee + safeSlip + safeArb
  const polaritySign = surfacePolarity < 0 ? -1 : 1
  const grid = []

  for (let hIdx = 0; hIdx < H_GRID_STEPS; hIdx += 1) {
    const hBars = horizonAxis[hIdx]
    const timeCarry = (Number(frame.netCarryPerBar) || 0) * hBars
    const row = []
    for (let pIdx = 0; pIdx < P_GRID_STEPS; pIdx += 1) {
      const price = priceAxis[pIdx]
      const clampedExit = isSell
        ? Math.min(stopPrice, Math.max(targetPrice, price))
        : Math.max(stopPrice, Math.min(targetPrice, price))
      const hitStop = isSell ? price >= stopPrice : price <= stopPrice
      const dirMove = isSell ? (entryRef - clampedExit) / entryRef : (clampedExit - entryRef) / entryRef
      const slipCost = hitStop ? safeSlip * 2 : safeSlip * 0.5
      const netReturn =
        (dirMove - safeFee - slipCost + timeCarry * 0.25) * Math.max(0.15, ballistics.constantRiskWeight)
      const signedEdge = polaritySign * netReturn
      const value = entryRef * (1 + signedEdge)
      const curvature = concentratedLpCurvature(price, deltaBand.long.cost, deltaBand.longRatio) ?? 0
      const inDeadband = Math.abs(price - entryRef) / entryRef <= deadbandHalf
      const zone = hitStop
        ? 'stop-danger'
        : inDeadband
          ? 'fee-deadband'
          : signedEdge >= 0
            ? 'positive-ev'
            : 'negative-ev'

      row.push({
        hIndex: hIdx,
        pIndex: pIdx,
        horizonBars: hBars,
        price,
        sqrtPrice: Math.sqrt(price),
        sqrtCoord: (Math.sqrt(price) - sqrtLow) / sqrtSpan,
        bandLow: deltaBand.long.low,
        bandCost: deltaBand.long.cost,
        bandHigh: deltaBand.long.high,
        ratio: deltaBand.longRatio,
        value,
        rawLpValue: concentratedLpValue(price, deltaBand.long.cost, deltaBand.longRatio) ?? price,
        netEdgeBps: signedEdge * 1e4,
        curvature,
        bleedPerBar: (Math.abs(curvature) * price * price * 0.5 * (effectiveIv * effectiveIv)) / annualBars,
        effectiveBleedPerBar: (Math.abs(curvature) * price * price * 0.5 * (effectiveIv * effectiveIv)) / annualBars,
        hysteresisBuffer: deadbandHalf,
        polarityScore: signedEdge,
        inRange: signedEdge > 0 && !hitStop,
        zone,
      })
    }
    grid.push(row)
  }

  return {
    sceneId: 'tactical-ballistics',
    surfacePolarity,
    side,
    effectiveIv,
    effectiveSlope,
    effectiveHorizon,
    waveClamped: false,
    deltaBand,
    valueAtMark: entryRef,
    curvatureAtMark: {
      curvature: concentratedLpCurvature(frame.markPrice, deltaBand.long.cost, deltaBand.longRatio) ?? 0,
      bleedPerBar: 0,
      bleedRatePerBar: 0,
      effectiveBleedPerBar: 0,
      effectiveBleedRatePerBar: 0,
      hysteresisBuffer: deadbandHalf,
    },
    horizonAxis,
    priceAxis,
    grid,
    sqrtLinearization,
    ballistics,
    wallTelemetry: {
      side,
      targetWallPrice: targetPrice,
      stopWallPrice: stopPrice,
      anchorPrice: frame.anchorPrice,
      uTargetProb: ballistics.ouTargetProb,
      stopProb: ballistics.ouStopProb,
      expectedBars: ballistics.ouExpectedBars,
    },
  }
}
