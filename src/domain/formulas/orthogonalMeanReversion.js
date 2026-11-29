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
 * Orthogonal decomposition of log price vs. log anchor dynamics:
 *   Delta ln P_t = -kappa_P * x_{t-1} + mu_P + eps_{P,t}
 *   Delta ln A_t = +kappa_A * x_{t-1} + mu_A + eps_{A,t}
 * where x_t = ln(P_t / A_t), with noise-scaled Hurwicz-Kendall bias correction
 *   noiseRatio = 1 - R^2_P,  kappa_{P,adj} = (T * kappa_P - 4 * noiseRatio) / (T - 3 * noiseRatio)
 * statistical t-test gate (tStatP >= minTStat), and explicit rejection of anchor-collapse regimes.
 */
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
  for (let k = 0; k < T; k += 1) {
    const dx = transitions[k].x - xBar
    const dyP = transitions[k].yP - yPBar
    const dyA = transitions[k].yA - yABar
    sxx += dx * dx
    sxP += dx * dyP
    sxA += dx * dyA
    sPP += dyP * dyP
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
  const tStatP = T > 2 && sseP > 1e-18 ? kappaP / Math.sqrt(sseP / ((T - 2) * sxx)) : kappaP > 0 ? Infinity : 0
  const noiseRatio = 1 - rSquaredP
  const kappaPAdj = (T * kappaP - 4 * noiseRatio) / (T - 3 * noiseRatio)
  const rhoPAdj = Math.exp(-kappaPAdj)

  if (kappaP >= 1 || kappaPAdj >= 1) {
    return invalidResult({
      regime: 'oscillating',
      rejectReason: 'oscillating-overcorrection',
      sampleSize: validObsCount,
      transitionCount: T,
      kappaP,
      kappaPAdj,
      kappaA,
      muP,
      muA,
      rhoPAdj,
      rSquaredP,
      tStatP,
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
      regime: 'anchor-collapse',
      rejectReason: kappaPAdj <= 0 ? 'anchor-collapse-with-non-positive-kappa-p' : 'anchor-drift-dominates-reversion',
      sampleSize: validObsCount,
      transitionCount: T,
      kappaP,
      kappaPAdj,
      kappaA,
      muP,
      muA,
      rhoPAdj,
      rSquaredP,
      tStatP,
      anchorCollapseDetected: true,
    })
  }

  if (!(kappaPAdj > 0)) {
    return invalidResult({
      regime: 'non-stationary',
      rejectReason: 'non-positive-adjusted-kappa-p',
      sampleSize: validObsCount,
      transitionCount: T,
      kappaP,
      kappaPAdj,
      kappaA,
      muP,
      muA,
      rhoPAdj,
      rSquaredP,
      tStatP,
      anchorCollapseDetected: false,
    })
  }

  const resolvedMinTStat = Number.isFinite(minTStat) && minTStat >= 0 ? minTStat : 2.5
  if (!(tStatP >= resolvedMinTStat)) {
    return invalidResult({
      regime: 'non-stationary',
      rejectReason: 'insignificant-kappa-p-tstat',
      sampleSize: validObsCount,
      transitionCount: T,
      kappaP,
      kappaPAdj,
      kappaA,
      muP,
      muA,
      rhoPAdj,
      rSquaredP,
      tStatP,
      anchorCollapseDetected: false,
    })
  }

  return {
    valid: true,
    regime: 'monotonic-decay',
    kappaP,
    kappaPAdj,
    kappaA,
    muP,
    muA,
    rhoPAdj,
    halfLifeBars: Math.log(2) / kappaPAdj,
    rSquaredP,
    tStatP,
    anchorCollapseDetected: false,
    rejectReason: null,
    sampleSize: validObsCount,
    transitionCount: T,
  }
}
