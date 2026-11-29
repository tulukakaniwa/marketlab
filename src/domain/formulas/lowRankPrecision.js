export { computeTailAwareWoodburyAdjustment, solveTailAwareWoodburyPrecision } from './tailWoodburyPrecision.js'

const isPos = (v) => Number.isFinite(v) && v > 0
const validVec = (x, M) => Array.isArray(x) && x.length === M && x.every(Number.isFinite)

function dot(a, b) {
  let s = 0
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]
  return s
}

const matVec = (mat, vec) => mat.map((row) => dot(row, vec))

function invertSymmetricPD(matrix) {
  const k = matrix.length
  const L = Array.from({ length: k }, () => new Array(k).fill(0))
  for (let i = 0; i < k; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = 0.5 * (matrix[i][j] + matrix[j][i])
      for (let m = 0; m < j; m += 1) sum -= L[i][m] * L[j][m]
      if (i === j) {
        if (!isPos(sum)) return null
        L[i][j] = Math.sqrt(sum)
      } else L[i][j] = sum / L[j][j]
    }
  }
  const inv = Array.from({ length: k }, () => new Array(k).fill(0))
  for (let col = 0; col < k; col += 1) {
    const y = new Array(k).fill(0)
    for (let i = 0; i < k; i += 1) {
      let sum = i === col ? 1 : 0
      for (let m = 0; m < i; m += 1) sum -= L[i][m] * y[m]
      y[i] = sum / L[i][i]
    }
    for (let i = k - 1; i >= 0; i -= 1) {
      let sum = y[i]
      for (let m = i + 1; m < k; m += 1) sum -= L[m][i] * inv[m][col]
      inv[i][col] = sum / L[i][i]
    }
  }
  for (let i = 0; i < k; i += 1) {
    for (let j = i + 1; j < k; j += 1) {
      const avg = 0.5 * (inv[i][j] + inv[j][i])
      inv[i][j] = avg
      inv[j][i] = avg
    }
  }
  return inv
}

/**
 * Exact O(M * k^2 + k^3) Woodbury covariance & precision operator for Sigma = B F B^T + D.
 * Never clamps user-supplied positive D[i] so algebraic identities hold to machine precision.
 */
export function solveWoodburyPrecision({ B = [], F = [], D = [] } = {}) {
  if (!Array.isArray(D) || D.length === 0 || !D.every(isPos)) return null
  const M = D.length
  if (!Array.isArray(B) || B.length !== M || !Array.isArray(B[0])) return null
  const k = B[0].length
  if (B.some((row) => !Array.isArray(row) || row.length !== k || !row.every(Number.isFinite))) return null
  const invD = D.map((d) => 1 / d)
  if (k === 0) return buildWoodburyOperator({ M, k: 0, B, F: [], D, invD, U: B, CInv: [] })

  if (!Array.isArray(F) || F.length !== k) return null
  for (let a = 0; a < k; a += 1) {
    if (!Array.isArray(F[a]) || F[a].length !== k || !F[a].every(Number.isFinite)) return null
    for (let b = a + 1; b < k; b += 1) {
      if (Math.abs(F[a][b] - F[b][a]) > 1e-10 * Math.max(1, Math.abs(F[a][b]), Math.abs(F[b][a]))) return null
    }
  }
  const FInv = invertSymmetricPD(F)
  if (!FInv) return null
  const U = B.map((row, i) => row.map((v) => v * invD[i]))
  const C = FInv.map((row) => [...row])
  for (let i = 0; i < M; i += 1) {
    for (let a = 0; a < k; a += 1) for (let b = 0; b < k; b += 1) C[a][b] += B[i][a] * U[i][b]
  }
  const CInv = invertSymmetricPD(C)
  return CInv ? buildWoodburyOperator({ M, k, B, F, D, invD, U, CInv }) : null
}

function buildWoodburyOperator({ M, k, B, F, D, invD, U, CInv }) {
  const precisionDiag = U.map((ui, i) => (k === 0 ? invD[i] : invD[i] - dot(ui, matVec(CInv, ui))))
  const btMul = (x) => {
    const p = new Array(k).fill(0)
    for (let i = 0; i < M; i += 1) for (let a = 0; a < k; a += 1) p[a] += B[i][a] * x[i]
    return p
  }
  const applyPrecision = (x) => {
    if (!validVec(x, M)) return null
    const u = x.map((xi, i) => xi * invD[i])
    if (k === 0) return u
    const s = matVec(CInv, btMul(u))
    return u.map((ui, i) => ui - dot(U[i], s))
  }
  const quadraticForm = (x) => {
    if (!validVec(x, M)) return null
    const u = x.map((xi, i) => xi * invD[i])
    const quad = dot(x, u)
    if (k === 0) return quad
    const t = btMul(u)
    return quad - dot(t, matVec(CInv, t))
  }
  const applyCovariance = (x) => {
    if (!validVec(x, M)) return null
    if (k === 0) return x.map((xi, i) => D[i] * xi)
    const q = matVec(F, btMul(x))
    return x.map((xi, i) => dot(B[i], q) + D[i] * xi)
  }
  const decomposeVariance = (w) => {
    if (!validVec(w, M)) return null
    let idiosyncraticVariance = 0
    for (let i = 0; i < M; i += 1) idiosyncraticVariance += D[i] * w[i] * w[i]
    const p = k > 0 ? btMul(w) : []
    const factorVariance = k > 0 ? dot(p, matVec(F, p)) : 0
    const totalVariance = factorVariance + idiosyncraticVariance
    const assetTotalVars = B.map((bi, i) => (k > 0 ? dot(bi, matVec(F, bi)) + D[i] : D[i]))
    return {
      factorVariance,
      idiosyncraticVariance,
      totalVariance,
      portfolioVol: Math.sqrt(Math.max(0, totalVariance)),
      factorShare: totalVariance > 0 ? factorVariance / totalVariance : 0,
      idiosyncraticShare: totalVariance > 0 ? idiosyncraticVariance / totalVariance : 0,
      assetTotalVars,
    }
  }
  const symMat = (fn) => {
    const out = Array.from({ length: M }, () => new Array(M).fill(0))
    for (let i = 0; i < M; i += 1) {
      for (let j = i; j < M; j += 1) {
        const val = fn(i, j)
        out[i][j] = val
        out[j][i] = val
      }
    }
    return out
  }
  const fB = k > 0 ? B.map((bi) => matVec(F, bi)) : []
  const cU = k > 0 ? U.map((ui) => matVec(CInv, ui)) : []
  return {
    dimension: M,
    rank: k,
    precisionDiag,
    applyPrecision,
    quadraticForm,
    applyCovariance,
    marginalVariance: applyCovariance,
    portfolioVariance: (w) => decomposeVariance(w)?.totalVariance ?? null,
    decomposeVariance,
    materializeCovariance: () => symMat((i, j) => (k > 0 ? dot(fB[i], B[j]) : 0) + (i === j ? D[i] : 0)),
    materializePrecision: () => symMat((i, j) => (i === j ? invD[i] : 0) - (k > 0 ? dot(cU[i], U[j]) : 0)),
  }
}

function sampleStats(arr, mask = null) {
  let sum = 0
  let cnt = 0
  for (let s = 0; s < arr.length; s += 1) {
    if (mask ? mask[s] : arr[s] !== null) {
      sum += arr[s]
      cnt += 1
    }
  }
  const mean = cnt > 0 ? sum / cnt : 0
  let sse = 0
  const centered = new Array(arr.length).fill(null)
  for (let s = 0; s < arr.length; s += 1) {
    if (mask ? mask[s] : arr[s] !== null) {
      const d = arr[s] - mean
      centered[s] = d
      sse += d * d
    }
  }
  return { centered, variance: cnt > 1 ? sse / (cnt - 1) : 0, count: cnt }
}

function regressFactorStep(sourceRows, validMasks, factorCentered, loadings, outResiduals, T, pushBeta) {
  for (let i = 0; i < sourceRows.length; i += 1) {
    let count = 0
    let sumV = 0
    for (let s = 0; s < T; s += 1) {
      if (validMasks[i][s] && (!factorCentered || factorCentered[s] !== null)) {
        sumV += sourceRows[i][s]
        count += 1
      }
    }
    const mean = count > 0 ? sumV / count : 0
    let beta = 0
    if (factorCentered && count >= 3) {
      let num = 0
      let den = 0
      for (let s = 0; s < T; s += 1) {
        if (!validMasks[i][s] || factorCentered[s] === null) continue
        num += (sourceRows[i][s] - mean) * factorCentered[s]
        den += factorCentered[s] * factorCentered[s]
      }
      beta = den > 0 ? num / den : 0
    }
    if (pushBeta) loadings[i].push(beta)
    for (let s = 0; s < T; s += 1) {
      if (validMasks[i][s]) {
        outResiduals[i][s] = sourceRows[i][s] - mean - beta * (factorCentered?.[s] ?? 0)
      }
    }
  }
}

function extractSecondFactorPower(E, validMasks, T) {
  const M = E.length
  let bestRow = -1
  let bestNorm = 0
  for (let i = 0; i < M; i += 1) {
    const n2 = dot(E[i], E[i])
    if (n2 > bestNorm) {
      bestNorm = n2
      bestRow = i
    }
  }
  if (bestRow < 0 || bestNorm <= 0) return null
  let u = new Array(M).fill(0)
  u[bestRow] = 1
  const v = new Array(T).fill(0)
  for (let iter = 0; iter < 12; iter += 1) {
    v.fill(0)
    for (let i = 0; i < M; i += 1) if (u[i] !== 0) for (let s = 0; s < T; s += 1) v[s] += E[i][s] * u[i]
    const vNorm = Math.sqrt(dot(v, v))
    if (!(vNorm > 1e-15)) return null
    for (let s = 0; s < T; s += 1) v[s] /= vNorm
    u = E.map((row) => dot(row, v))
    const uNorm = Math.sqrt(dot(u, u))
    if (!(uNorm > 1e-15)) return null
    for (let i = 0; i < M; i += 1) u[i] /= uNorm
  }
  return Array.from({ length: T }, (_, s) => {
    let any = false
    let val = 0
    for (let i = 0; i < M; i += 1) {
      if (validMasks[i][s]) any = true
      val += E[i][s] * u[i]
    }
    return any ? val : null
  })
}

/**
 * Strictly causal O(M * T) factor model estimation over [startIdx .. endIndex].
 */
export function estimateCausalFactorModel(returnSeriesByAsset, options = {}) {
  const {
    endIndex = null,
    lookback = 60,
    maxRank = 2,
    minSamples = 5,
    leaderIndex = null,
    minIdioVar = 1e-8,
    minFactorVar = 1e-10,
    idioShrinkage = 0.1,
    symbols = null,
  } = options
  if (!Array.isArray(returnSeriesByAsset) || returnSeriesByAsset.length === 0) return null
  const M = returnSeriesByAsset.length
  const seriesList = returnSeriesByAsset.map((item) => (Array.isArray(item) ? item : item?.returns))
  if (seriesList.some((s) => !Array.isArray(s) || s.length === 0)) return null
  const maxLen = Math.min(...seriesList.map((s) => s.length))
  const resolvedEnd = endIndex == null ? maxLen - 1 : Number.isInteger(endIndex) ? Math.min(endIndex, maxLen - 1) : -1
  if (resolvedEnd < 0) return null
  const startIdx = Number.isFinite(lookback) && lookback > 0 ? Math.max(0, resolvedEnd - Math.floor(lookback) + 1) : 0
  const T = resolvedEnd - startIdx + 1
  if (T < Math.max(3, minSamples)) return null

  const assetSymbols = returnSeriesByAsset.map(
    (item, i) => (Array.isArray(symbols) && symbols[i]) || (!Array.isArray(item) && item?.symbol) || `A${i}`,
  )
  const validMasks = seriesList.map((s) => Array.from({ length: T }, (_, k) => Number.isFinite(s[startIdx + k])))
  const rawSlice = seriesList.map((s, i) =>
    Array.from({ length: T }, (_, k) => (validMasks[i][k] ? s[startIdx + k] : 0)),
  )
  const rankTarget = Math.max(0, Math.min(2, Math.floor(Number(maxRank) || 0), M))
  const hasLeader = Number.isInteger(leaderIndex) && leaderIndex >= 0 && leaderIndex < M

  const f1 = sampleStats(
    Array.from({ length: T }, (_, s) => {
      if (hasLeader && validMasks[leaderIndex][s]) return rawSlice[leaderIndex][s]
      let sum = 0
      let cnt = 0
      for (let i = 0; i < M; i += 1)
        if (validMasks[i][s]) {
          sum += rawSlice[i][s]
          cnt += 1
        }
      return cnt > 0 ? sum / cnt : null
    }),
  )
  const factorSeries = []
  const factorNames = []
  const loadings = Array.from({ length: M }, () => [])
  const residuals = Array.from({ length: M }, () => new Array(T).fill(0))

  if (rankTarget >= 1 && f1.variance > minFactorVar) {
    factorSeries.push(f1.centered)
    factorNames.push(hasLeader ? `leader-${assetSymbols[leaderIndex]}` : 'causal-market')
    regressFactorStep(rawSlice, validMasks, f1.centered, loadings, residuals, T, true)
  } else {
    regressFactorStep(rawSlice, validMasks, null, loadings, residuals, T, false)
  }
  if (factorSeries.length === 1 && rankTarget >= 2 && M >= 2) {
    const f2Raw = extractSecondFactorPower(residuals, validMasks, T)
    const f2 = f2Raw ? sampleStats(f2Raw) : null
    if (f2 && f2.variance > minFactorVar) {
      factorSeries.push(f2.centered)
      factorNames.push('causal-residual-spread')
      regressFactorStep(residuals, validMasks, f2.centered, loadings, residuals, T, true)
    }
  }
  const rank = factorSeries.length
  const F = Array.from({ length: rank }, (_, a) =>
    Array.from({ length: rank }, (_, b) => {
      let sum = 0
      let cnt = 0
      for (let s = 0; s < T; s += 1) {
        if (factorSeries[a][s] !== null && factorSeries[b][s] !== null) {
          sum += factorSeries[a][s] * factorSeries[b][s]
          cnt += 1
        }
      }
      return (cnt > 1 ? sum / (cnt - 1) : 0) + (a === b ? minFactorVar : 0)
    }),
  )
  const rawVars = residuals.map((res, i) => {
    const st = sampleStats(res, validMasks[i])
    return st.count >= 3 ? st.variance : null
  })
  const validVars = rawVars.filter((v) => v !== null)
  const meanVar = validVars.length > 0 ? validVars.reduce((a, b) => a + b, 0) / validVars.length : minIdioVar
  const shrink = Math.max(0, Math.min(1, Number.isFinite(idioShrinkage) ? idioShrinkage : 0.1))
  const D = rawVars.map((v) => Math.max(minIdioVar, (1 - shrink) * (v ?? meanVar) + shrink * meanVar))
  const operator = solveWoodburyPrecision({ B: loadings, F, D })
  if (!operator) return null
  const eqDecomp = operator.decomposeVariance(new Array(M).fill(1 / M))
  const assetBreakdown = loadings.map((row, i) => {
    const totalVar = eqDecomp.assetTotalVars[i]
    const factorShare = totalVar > 0 ? Math.max(0, totalVar - D[i]) / totalVar : 0
    return {
      index: i,
      symbol: assetSymbols[i],
      loadings: row,
      idiosyncraticVar: D[i],
      totalVar,
      factorShare,
      rSquared: factorShare,
    }
  })
  return {
    status: 'ready',
    B: loadings,
    F,
    D,
    factorNames,
    factorVarianceShare: eqDecomp.factorShare,
    idiosyncraticVarianceShare: eqDecomp.idiosyncraticShare,
    assetBreakdown,
    sampleCount: T,
    assetCount: M,
    rank,
    endIndex: resolvedEnd,
    operator,
  }
}

export function computeWoodburyMarginalAdjustment({
  candidateIndex,
  activeWeights = [],
  baseScore = 0,
  factorModel = null,
  penaltyScale = 0.5,
  minMultiplier = 0.1,
} = {}) {
  const unchanged = {
    baseScore: 0,
    adjustedScore: 0,
    overlapCorrelation: 0,
    marginalVariance: 0,
    precisionDiag: null,
    penaltyMultiplier: 1,
  }
  if (!Number.isFinite(baseScore) || baseScore <= 0) return unchanged
  const op = factorModel?.operator
  if (
    !op ||
    !Number.isInteger(candidateIndex) ||
    candidateIndex < 0 ||
    candidateIndex >= factorModel.assetCount ||
    activeWeights.length !== factorModel.assetCount
  ) {
    return { ...unchanged, baseScore, adjustedScore: baseScore }
  }
  const covVec = op.applyCovariance(activeWeights)
  const portfolioVol = Math.sqrt(Math.max(0, op.portfolioVariance(activeWeights) ?? 0))
  const candidateVol = Math.sqrt(
    Math.max(0, factorModel.assetBreakdown?.[candidateIndex]?.totalVar ?? factorModel.D?.[candidateIndex] ?? 0),
  )
  const marginalCov = covVec ? covVec[candidateIndex] : 0
  const rawCorr = portfolioVol > 1e-12 && candidateVol > 1e-12 ? marginalCov / (portfolioVol * candidateVol) : 0
  const overlapCorrelation = Math.max(-1, Math.min(1, rawCorr))
  const safePenalty = Math.max(0, Math.min(1, Number.isFinite(penaltyScale) ? penaltyScale : 0.5))
  const safeMinMult = Math.max(0.01, Math.min(1, Number.isFinite(minMultiplier) ? minMultiplier : 0.1))
  const penaltyMultiplier = Math.max(safeMinMult, 1 - safePenalty * Math.max(0, overlapCorrelation))
  return {
    baseScore,
    adjustedScore: baseScore * penaltyMultiplier,
    overlapCorrelation,
    marginalVariance: marginalCov,
    precisionDiag: op.precisionDiag[candidateIndex],
    penaltyMultiplier,
  }
}
