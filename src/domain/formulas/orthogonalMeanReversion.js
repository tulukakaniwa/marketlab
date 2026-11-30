function invalidResult({
  regime,
  rejectReason,
  sampleSize = 0,
  transitionCount = 0,
  kappaP = null,
  kappaPAdj = null,
  kappaA = null,
  muP = null,
  muA = null,
  rhoPAdj = null,
  rhoState = null,
  stambaughGamma = null,
  rSquaredP = null,
  tStatP = null,
  anchorCollapseDetected = false,
}) {
  return {
    valid: false,
    regime,
    kappaP,
    kappaPAdj,
    kappaA,
    muP,
    muA,
    rhoPAdj,
    rhoState,
    stambaughGamma,
    halfLifeBars: null,
    rSquaredP,
    tStatP,
    anchorCollapseDetected,
    rejectReason,
    sampleSize,
    transitionCount,
  }
}

/**
 * Exact Stambaugh (1999) + Kendall (1954) finite-sample bias correction for coupled bivariate system:
 *   Delta ln P_t = -kappa_P * x_{t-1} + mu_P + eps_{P,t}
 *   Delta ln A_t = +kappa_A * x_{t-1} + mu_A + eps_{A,t}
 *   => x_t = alpha_x + rho_x * x_{t-1} + u_t,   rho_x = 1 - (kappa_P + kappa_A),  u_t = eps_{P,t} - eps_{A,t}
 * Projecting eps_{P,t} = gamma_{Pu} * u_t + eta_t (Cov(eta_t, u_s) = 0) yields Stambaugh's exact identity:
 *   E[kappa_P_hat - kappa_P] = -gamma_{Pu} * E[rho_x_hat - rho_x] = +gamma_{Pu} * (1 + 3*rho_x) / T + O(T^-2)
 *   => kappa_{P,adj} = kappa_P_hat - gamma_{Pu}_hat * (1 + 3 * rho_x_hat) / (T - 3)
 * Collapses identically to Kendall's (T * kappa_P_hat - 4) / (T - 3) when anchor is constant (eps_A === 0 => gamma_{Pu} === 1),
 * and vanishes identically on noiseless deterministic trajectories (SSE_u === 0 => bias === 0).
 */
export function computeStambaughKendallBias({ kappaP, kappaA, sseP, sseA, ssePA, sxx, T }) {
  const rhoState = Math.max(-0.999, Math.min(1.5, 1 - (kappaP + kappaA)))
  const sseU = Math.max(0, sseP - 2 * ssePA + sseA)
  const noiseScale = Math.max(sseP + sseA, sxx, 1e-30)
  if (!(T > 3) || sseU <= 1e-16 * noiseScale) {
    return { kappaPAdj: kappaP, rhoState, stambaughGamma: 0 }
  }
  const ssePU = sseP - ssePA
  const rawGamma = ssePU / sseU
  const stambaughGamma = Math.max(-4, Math.min(4, rawGamma))
  const kendallBias = (1 + 3 * rhoState) / (T - 3)
  const kappaPAdj = kappaP - stambaughGamma * kendallBias
  return { kappaPAdj, rhoState, stambaughGamma }
}

export function decomposeAnchoredMeanReversion({ priceSeries, anchorSeries, minSamples = 12, minTStat = 2.5 } = {}) {
  if (!Array.isArray(priceSeries) || !Array.isArray(anchorSeries)) {
    return invalidResult({ regime: 'insufficient-history', rejectReason: 'invalid-series' })
  }
  const len = Math.min(priceSeries.length, anchorSeries.length)
  if (len < 2) {
    return invalidResult({ regime: 'insufficient-history', rejectReason: 'insufficient-samples', sampleSize: len })
  }

  const minReq = Math.max(5, Number.isInteger(minSamples) ? minSamples : 12)
  let validObsCount = 0
  let lastValidDev = 0
  const transitions = []

  const isValidAt = (i) =>
    Number.isFinite(priceSeries[i]) && priceSeries[i] > 0 && Number.isFinite(anchorSeries[i]) && anchorSeries[i] > 0

  let prevValid = false
  for (let i = 0; i < len; i += 1) {
    const curValid = isValidAt(i)
    if (curValid) {
      validObsCount += 1
      lastValidDev = Math.log(priceSeries[i] / anchorSeries[i])
      if (prevValid) {
        transitions.push({
          x: Math.log(priceSeries[i - 1] / anchorSeries[i - 1]),
          yP: Math.log(priceSeries[i] / priceSeries[i - 1]),
          yA: Math.log(anchorSeries[i] / anchorSeries[i - 1]),
        })
      }
    }
    prevValid = curValid
  }

  const T = transitions.length
  if (validObsCount < minReq || T < 5) {
    return invalidResult({
      regime: 'insufficient-history',
      rejectReason: 'insufficient-samples',
      sampleSize: validObsCount,
      transitionCount: T,
    })
  }

  let sumX = 0
  let sumYP = 0
  let sumYA = 0
  for (let k = 0; k < T; k += 1) {
    sumX += transitions[k].x
    sumYP += transitions[k].yP
    sumYA += transitions[k].yA
  }
  const xBar = sumX / T
  const yPBar = sumYP / T
  const yABar = sumYA / T

  let sxx = 0
  let sxP = 0
  let sxA = 0
  let sPP = 0
  let sAA = 0
  let sPA = 0
  for (let k = 0; k < T; k += 1) {
    const dx = transitions[k].x - xBar
    const dyP = transitions[k].yP - yPBar
    const dyA = transitions[k].yA - yABar
    sxx += dx * dx
    sxP += dx * dyP
    sxA += dx * dyA
    sPP += dyP * dyP
    sAA += dyA * dyA
    sPA += dyP * dyA
  }

  const refDev = Math.abs(lastValidDev) > 1e-12 ? lastValidDev : xBar

  if (sxx <= 1e-18) {
    const sameDirectionDrift = (refDev < 0 && yABar < 0) || (refDev > 0 && yABar > 0)
    return invalidResult({
      regime: sameDirectionDrift ? 'anchor-collapse' : 'non-stationary',
      rejectReason: 'degenerate-deviation-variance',
      sampleSize: validObsCount,
      transitionCount: T,
      kappaP: 0,
      kappaPAdj: 0,
      kappaA: 0,
      muP: yPBar,
      muA: yABar,
      rhoPAdj: 1,
      rhoState: 1,
      stambaughGamma: 0,
      rSquaredP: 0,
      anchorCollapseDetected: sameDirectionDrift,
    })
  }

  const kappaP = -sxP / sxx
  const muP = yPBar + kappaP * xBar
  const kappaA = sxA / sxx
  const muA = yABar - kappaA * xBar
  const rSquaredP = sPP > 1e-18 ? Math.max(0, Math.min(1, (sxP * sxP) / (sxx * sPP))) : 0

  const sseP = Math.max(0, sPP - (sxP * sxP) / sxx)
  const sseA = Math.max(0, sAA - (sxA * sxA) / sxx)
  const ssePA = sPA - (sxP * sxA) / sxx
  const tStatP = T > 2 && sseP > 1e-18 ? kappaP / Math.sqrt(sseP / ((T - 2) * sxx)) : kappaP > 0 ? Infinity : 0
  const { kappaPAdj, rhoState, stambaughGamma } = computeStambaughKendallBias({
    kappaP,
    kappaA,
    sseP,
    sseA,
    ssePA,
    sxx,
    T,
  })
  const rhoPAdj = Math.exp(-kappaPAdj)

  const commonStats = {
    sampleSize: validObsCount,
    transitionCount: T,
    kappaP,
    kappaPAdj,
    kappaA,
    muP,
    muA,
    rhoPAdj,
    rhoState,
    stambaughGamma,
    rSquaredP,
    tStatP,
  }

  if (kappaP >= 1 || kappaPAdj >= 1) {
    return invalidResult({
      ...commonStats,
      regime: 'oscillating',
      rejectReason: 'oscillating-overcorrection',
      anchorCollapseDetected: false,
    })
  }

  const sigmaX = Math.sqrt(sxx / T)
  const sameDirectionDrift = (refDev < 0 && muA < 0) || (refDev > 0 && muA > 0)
  const anchorCollapseDetected = Boolean(
    sameDirectionDrift && (kappaPAdj <= 0 || Math.abs(muA) >= kappaPAdj * Math.max(Math.abs(refDev), sigmaX, 1e-6)),
  )

  if (anchorCollapseDetected) {
    return invalidResult({
      ...commonStats,
      regime: 'anchor-collapse',
      rejectReason: kappaPAdj <= 0 ? 'anchor-collapse-with-non-positive-kappa-p' : 'anchor-drift-dominates-reversion',
      anchorCollapseDetected: true,
    })
  }

  if (!(kappaPAdj > 0)) {
    return invalidResult({
      ...commonStats,
      regime: 'non-stationary',
      rejectReason: 'non-positive-adjusted-kappa-p',
      anchorCollapseDetected: false,
    })
  }

  const resolvedMinTStat = Number.isFinite(minTStat) && minTStat >= 0 ? minTStat : 2.5
  if (!(tStatP >= resolvedMinTStat)) {
    return invalidResult({
      ...commonStats,
      regime: 'non-stationary',
      rejectReason: 'insignificant-kappa-p-tstat',
      anchorCollapseDetected: false,
    })
  }

  return {
    valid: true,
    regime: 'monotonic-decay',
    ...commonStats,
    halfLifeBars: Math.log(2) / kappaPAdj,
    anchorCollapseDetected: false,
    rejectReason: null,
  }
}
