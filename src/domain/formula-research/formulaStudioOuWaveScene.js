import {
  computeExactConvexityBleed,
  concentratedLpCurvature,
  concentratedLpValue,
} from '../formulas/exactConvexityBleed.js'
import { getExponentialDeltaBands } from '../formulas/exponentialDeltaBands.js'
import { solveOuBarrierPassage } from '../formulas/ouBarrierPassage.js'

const T_STEPS = 24
const P_STEPS = 49
const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)

/**
 * Backward-Euler / Thomas tridiagonal forward Fokker-Planck density evolution
 * on [min(stop, target), max(stop, target)] using the cancellation-free
 * Scharfetter-Gummel / Il'in Markov generator so survival + wall fluxes === 1.
 */
export function evolveOuBarrierDensityWave({
  spotPrice,
  anchorPrice,
  stopPrice,
  targetPrice,
  side = 'buy',
  kappaP = 0.05,
  muA = 0,
  sigmaAnnual = 0.45,
  barsPerYear = 365,
  horizonBars = 12,
  tSteps = T_STEPS,
  gridSize = P_STEPS,
} = {}) {
  const safeSide = side === 'sell' ? 'sell' : 'buy'
  if (
    ![spotPrice, anchorPrice, stopPrice, targetPrice, kappaP, muA, sigmaAnnual, barsPerYear, horizonBars].every(
      Number.isFinite,
    )
  ) {
    return { valid: false, reason: 'non-finite-input', steps: [] }
  }
  if (
    spotPrice <= 0 ||
    anchorPrice <= 0 ||
    stopPrice <= 0 ||
    targetPrice <= 0 ||
    sigmaAnnual <= 0 ||
    barsPerYear <= 0 ||
    horizonBars <= 0
  ) {
    return { valid: false, reason: 'non-positive-input', steps: [] }
  }
  const validOrdering = safeSide === 'buy' ? stopPrice < targetPrice : targetPrice < stopPrice
  if (!validOrdering) return { valid: false, reason: 'invalid-barrier-ordering', steps: [] }

  const G = Math.max(12, Math.min(200, Math.floor(gridSize)))
  const N = Math.max(4, Math.min(96, Math.floor(tSteps)))
  const L = Math.min(stopPrice, targetPrice)
  const U = Math.max(stopPrice, targetPrice)
  const dP = (U - L) / G
  const dt = horizonBars / N
  const sigmaBar = sigmaAnnual / Math.sqrt(barsPerYear)
  const safeKappa = Math.max(0, kappaP)

  const alpha = new Float64Array(G + 1)
  const beta = new Float64Array(G + 1)
  const gamma = new Float64Array(G + 1)

  for (let i = 1; i < G; i += 1) {
    const P = L + i * dP
    const mu = safeKappa * (anchorPrice - P) + muA * P
    const sigma = sigmaBar * P
    const diff = 0.5 * sigma * sigma
    const xi = (mu * dP) / Math.max(1e-18, sigma * sigma)
    const absXi = Math.abs(xi)
    let a
    let g
    if (absXi < 1e-4) {
      const dEff = diff * (1 + (xi * xi) / 3 - Math.pow(xi, 4) / 45)
      a = dEff / (dP * dP) - mu / (2 * dP)
      g = dEff / (dP * dP) + mu / (2 * dP)
    } else {
      const expNeg = Math.exp(-2 * absXi)
      const denom = -Math.expm1(-2 * absXi)
      const s = Math.abs(mu) / (dP * denom)
      if (mu >= 0) {
        g = s
        a = s * expNeg
      } else {
        a = s
        g = s * expNeg
      }
    }
    alpha[i] = Math.max(0, a)
    gamma[i] = Math.max(0, g)
    beta[i] = alpha[i] + gamma[i]
  }

  // Initial narrow packet at spotPrice over interior nodes 1..G-1
  let p = new Float64Array(G + 1)
  const spread = Math.max(dP * 1.15, (U - L) * 0.03)
  let initSum = 0
  for (let i = 1; i < G; i += 1) {
    const P = L + i * dP
    const z = (P - spotPrice) / spread
    p[i] = Math.exp(-0.5 * z * z)
    initSum += p[i]
  }
  if (initSum <= 0) {
    const k = Math.max(1, Math.min(G - 1, Math.round((spotPrice - L) / dP)))
    p[k] = 1
    initSum = 1
  }
  for (let i = 1; i < G; i += 1) p[i] /= initSum

  // Forward adjoint M = I - dt * Q^T (strictly diagonally dominant M-matrix)
  const m = G - 1
  const sub = new Float64Array(m)
  const diag = new Float64Array(m)
  const sup = new Float64Array(m)
  for (let k = 0; k < m; k += 1) {
    const i = k + 1
    diag[k] = 1 + dt * beta[i]
    sub[k] = k > 0 ? -dt * gamma[i - 1] : 0
    sup[k] = k < m - 1 ? -dt * alpha[i + 1] : 0
  }

  let cumLeftFlux = 0
  let cumRightFlux = 0
  const steps = []
  const cPrime = new Float64Array(m)
  const dRhs = new Float64Array(m)

  for (let n = 0; n < N; n += 1) {
    if (n > 0) {
      cPrime[0] = m > 1 ? sup[0] / diag[0] : 0
      dRhs[0] = p[1] / diag[0]
      for (let k = 1; k < m; k += 1) {
        const denom = diag[k] - sub[k] * cPrime[k - 1]
        cPrime[k] = k < m - 1 ? sup[k] / denom : 0
        dRhs[k] = (p[k + 1] - sub[k] * dRhs[k - 1]) / denom
      }
      const nextP = new Float64Array(G + 1)
      nextP[m] = dRhs[m - 1]
      for (let k = m - 2; k >= 0; k -= 1) {
        nextP[k + 1] = Math.max(0, dRhs[k] - cPrime[k] * nextP[k + 2])
      }
      p = nextP
      cumLeftFlux += dt * alpha[1] * p[1]
      cumRightFlux += dt * gamma[G - 1] * p[G - 1]
    }

    let survivalMass = 0
    for (let i = 1; i < G; i += 1) survivalMass += p[i]
    const targetWallFlux = safeSide === 'buy' ? cumRightFlux : cumLeftFlux
    const stopWallFlux = safeSide === 'buy' ? cumLeftFlux : cumRightFlux
    const prices = new Array(G + 1)
    const densities = new Array(G + 1)
    for (let i = 0; i <= G; i += 1) {
      prices[i] = L + i * dP
      densities[i] = i === 0 || i === G ? 0 : p[i] / dP
    }
    steps.push({
      tIndex: n,
      tBars: (n + 1) * dt,
      prices,
      densities,
      survivalMass,
      targetWallFlux,
      stopWallFlux,
      conservationSum: survivalMass + targetWallFlux + stopWallFlux,
    })
  }

  const last = steps.at(-1)
  return {
    valid: true,
    side: safeSide,
    lowerBound: L,
    upperBound: U,
    dP,
    dt,
    steps,
    finalSurvivalMass: last?.survivalMass ?? 1,
    finalTargetFlux: last?.targetWallFlux ?? 0,
    finalStopFlux: last?.stopWallFlux ?? 0,
  }
}

export function buildOuWaveSurface({
  frame,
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

  const stopPrice =
    pos(sqrtLinearization?.stopPrice) ??
    (side === 'sell'
      ? Math.max(frame.markPrice * 1.03, deltaBand.short.high)
      : Math.min(frame.markPrice * 0.97, deltaBand.long.low))
  const targetPrice =
    pos(sqrtLinearization?.targetPrice) ??
    (side === 'sell'
      ? Math.min(frame.markPrice * 0.96, deltaBand.short.low)
      : Math.max(frame.markPrice * 1.04, deltaBand.long.high))

  const safeStop =
    side === 'buy' ? Math.min(stopPrice, frame.markPrice * 0.99) : Math.max(stopPrice, frame.markPrice * 1.01)
  const safeTarget =
    side === 'buy' ? Math.max(targetPrice, frame.markPrice * 1.01) : Math.min(targetPrice, frame.markPrice * 0.99)
  const kappaP = Math.max(0.01, Number.isFinite(frame.kappaPAdj) && frame.kappaPAdj > 0 ? frame.kappaPAdj : 0.05)
  const muA = Number.isFinite(frame.muA) ? frame.muA : 0

  const ouPassage = solveOuBarrierPassage({
    spotPrice: frame.markPrice,
    anchorPrice: frame.anchorPrice,
    stopPrice: safeStop,
    targetPrice: safeTarget,
    side,
    kappaP,
    muA,
    sigmaAnnual: effectiveIv,
    barsPerYear: annualBars,
    gridSize: 120,
  })
  const wave = evolveOuBarrierDensityWave({
    spotPrice: frame.markPrice,
    anchorPrice: frame.anchorPrice,
    stopPrice: safeStop,
    targetPrice: safeTarget,
    side,
    kappaP,
    muA,
    sigmaAnnual: effectiveIv,
    barsPerYear: annualBars,
    horizonBars: Math.max(2, effectiveHorizon),
    tSteps: T_STEPS,
    gridSize: P_STEPS - 1,
  })

  const polaritySign = surfacePolarity < 0 ? -1 : surfacePolarity === 0 ? 0 : 1
  const steps = wave.steps
  const horizonAxis = steps.map((s) => Math.max(1, Math.round(s.tBars)))
  const priceAxis = steps[0]?.prices ?? []
  const sqrtLow = Math.sqrt(deltaBand.long.low)
  const sqrtHigh = Math.sqrt(deltaBand.long.high)
  const sqrtSpan = Math.max(1e-12, sqrtHigh - sqrtLow)
  const bandCost = deltaBand.long.cost
  const ratio = deltaBand.longRatio

  let peakDensity = 1e-12
  for (const st of steps) {
    for (const d of st.densities) if (d > peakDensity) peakDensity = d
  }

  const grid = steps.map((st, hIdx) =>
    st.prices.map((price, pIdx) => {
      const density = st.densities[pIdx] ?? 0
      const normDensity = density / peakDensity
      const signedDensity = polaritySign === 0 ? normDensity : polaritySign * normDensity
      const curvature = concentratedLpCurvature(price, bandCost, ratio) ?? 0
      const value = concentratedLpValue(price, bandCost, ratio) ?? price
      const bleed = computeExactConvexityBleed({
        price,
        nextPrice: frame.markPrice,
        sigmaDiffBar: effectiveIv / Math.sqrt(annualBars),
        sigmaJumpBar: 0,
        feeRate: safeArb,
        C: bandCost,
        r: ratio,
      })
      return {
        hIndex: hIdx,
        pIndex: pIdx,
        tBars: st.tBars,
        horizonBars: horizonAxis[hIdx],
        price,
        sqrtPrice: Math.sqrt(price),
        sqrtCoord: (Math.sqrt(price) - sqrtLow) / sqrtSpan,
        bandLow: deltaBand.long.low,
        bandCost,
        bandHigh: deltaBand.long.high,
        ratio,
        density,
        normDensity,
        signedDensity,
        value,
        curvature,
        bleedPerBar: bleed?.totalBleed ?? 0,
        effectiveBleedPerBar: bleed?.totalBleed ?? 0,
        hysteresisBuffer: 0,
        cumulativeTargetFlux: st.targetWallFlux,
        cumulativeStopFlux: st.stopWallFlux,
        survivalMass: st.survivalMass,
        inRange: price > Math.min(safeStop, safeTarget) && price < Math.max(safeStop, safeTarget),
        zone: pIdx === 0 || pIdx === st.prices.length - 1 ? 'absorbing-wall' : 'ou-corridor',
      }
    }),
  )

  return {
    sceneId: 'ou-barrier-wave',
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
    wallTelemetry: {
      side,
      targetWallPrice: safeTarget,
      stopWallPrice: safeStop,
      anchorPrice: frame.anchorPrice,
      kappaP,
      muA,
      uTargetProb: ouPassage?.valid ? ouPassage.uTargetProb : wave.finalTargetFlux,
      stopProb: ouPassage?.valid ? ouPassage.stopProb : wave.finalStopFlux,
      expectedBars: ouPassage?.valid ? ouPassage.expectedBars : effectiveHorizon,
      finalSurvivalMass: wave.finalSurvivalMass,
      finalTargetFlux: wave.finalTargetFlux,
      finalStopFlux: wave.finalStopFlux,
      peakDensity,
    },
  }
}
