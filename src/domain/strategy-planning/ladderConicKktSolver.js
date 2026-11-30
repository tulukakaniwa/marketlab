/**
 * Exact Strong Markov (2d + 1)-state nested stopping partition covariance builder
 * and exact KKT active-set solver for maximum-Sharpe passive limit-order ladders.
 *
 * Theorem 5.1 & 5.2:
 * 1. For ordered passive rungs between P_0 and S_eff (F_d subset ... subset F_1),
 *    stopping-depth increments Delta p_r = p_r - p_{r+1} >= 0 (with p_{d+1} := 0) and
 *    pi_0 = 1 - p_1 >= 0 form an exact probability measure on 2d + 1 mutually exclusive outcomes.
 *    In pure diffusion (tox_r === 1), marginal win probability satisfies the Strong Markov
 *    scale-function identity: sum_{r=j}^{d-1} (p_r - p_{r+1}) + p_d * u(P_d) === p_j * u(P_j).
 *    Consequently Sigma = Cov_pi(X) is constructively symmetric positive semi-definite (Sigma >= 0).
 * 2. By conic tangency duality (Markowitz-Tobin separation on R_+^k), maximizing portfolio Sharpe
 *    w^T e / sqrt(w^T Sigma_reg w) over {w >= 0, 1^T w = 1, w^T e > 0} is strictly equivalent to
 *    solving the strictly convex conic QP:
 *      z* = argmin_{z >= 0} [ 0.5 * z^T Sigma_reg z - e^T z ],   w* = z* / (1^T z*),
 *    characterized by exact KKT complementarity: z* >= 0, Sigma_reg z* - e >= 0, z*^T (Sigma_reg z* - e) = 0.
 */

function solveDenseLinearSystem(matrix, rhs) {
  const n = rhs.length
  const aug = Array.from({ length: n }, (_, i) => [...matrix[i], rhs[i]])

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col
    let maxVal = Math.abs(aug[col][col])
    for (let row = col + 1; row < n; row += 1) {
      const candidate = Math.abs(aug[row][col])
      if (candidate > maxVal) {
        maxVal = candidate
        pivotRow = row
      }
    }
    if (!(maxVal > 1e-18) || !Number.isFinite(maxVal)) return null
    if (pivotRow !== col) {
      const tmp = aug[col]
      aug[col] = aug[pivotRow]
      aug[pivotRow] = tmp
    }
    const pivot = aug[col][col]
    for (let row = col + 1; row < n; row += 1) {
      const factor = aug[row][col] / pivot
      if (factor === 0) continue
      for (let k = col; k <= n; k += 1) {
        aug[row][k] -= factor * aug[col][k]
      }
    }
  }

  const sol = new Array(n).fill(0)
  for (let i = n - 1; i >= 0; i -= 1) {
    let sum = aug[i][n]
    for (let j = i + 1; j < n; j += 1) sum -= aug[i][j] * sol[j]
    sol[i] = sum / aug[i][i]
    if (!Number.isFinite(sol[i])) return null
  }
  return sol
}

function computeKktResidual(Sigma, e, z) {
  let maxRes = 0
  for (let i = 0; i < e.length; i += 1) {
    let gradI = -e[i]
    for (let j = 0; j < e.length; j += 1) gradI += Sigma[i][j] * z[j]
    // Natural complementarity function phi(z_i, grad_i) = min(z_i, grad_i) === 0 iff KKT holds
    const comp = Math.abs(Math.min(z[i], gradI))
    if (comp > maxRes) maxRes = comp
  }
  return maxRes
}

export function solveConicSharpeKkt(Sigma, e) {
  const k = e.length
  if (k === 0) return { z: [], weights: [], kktResidual: 0, sharpeRatio: 0 }
  if (k === 1) {
    const z0 = e[0] > 0 && Sigma[0][0] > 0 ? e[0] / Sigma[0][0] : 0
    const sharpe = z0 > 0 ? e[0] / Math.sqrt(Sigma[0][0]) : 0
    return {
      z: [z0],
      weights: z0 > 0 ? [1] : [0],
      kktResidual: computeKktResidual(Sigma, e, [z0]),
      sharpeRatio: sharpe,
    }
  }

  let bestZ = null
  let bestObj = 0

  if (k <= 8) {
    const totalMasks = 1 << k
    for (let mask = 1; mask < totalMasks; mask += 1) {
      const idx = []
      for (let bit = 0; bit < k; bit += 1) {
        if ((mask >> bit) & 1) idx.push(bit)
      }
      const subSigma = idx.map((r) => idx.map((c) => Sigma[r][c]))
      const subE = idx.map((r) => e[r])
      const subZ = solveDenseLinearSystem(subSigma, subE)
      if (!subZ || subZ.some((v) => v < -1e-12)) continue

      const fullZ = new Array(k).fill(0)
      for (let s = 0; s < idx.length; s += 1) fullZ[idx[s]] = Math.max(0, subZ[s])

      let dualFeasible = true
      let quad = 0
      let lin = 0
      for (let i = 0; i < k; i += 1) {
        let szI = 0
        for (let j = 0; j < k; j += 1) szI += Sigma[i][j] * fullZ[j]
        const gradI = szI - e[i]
        if (gradI < -1e-9 * Math.max(1, Math.abs(e[i]))) {
          dualFeasible = false
          break
        }
        quad += fullZ[i] * szI
        lin += fullZ[i] * e[i]
      }
      if (!dualFeasible) continue
      const obj = 0.5 * quad - lin
      if (obj < bestObj) {
        bestObj = obj
        bestZ = fullZ
      }
    }
  }

  // Fallback projected Gauss-Seidel (for k > 8 or extreme near-collinear conditioning)
  if (!bestZ) {
    const z = e.map((ei, i) => (ei > 0 && Sigma[i][i] > 0 ? ei / Sigma[i][i] : 0))
    for (let iter = 0; iter < 200; iter += 1) {
      let maxDiff = 0
      for (let i = 0; i < k; i += 1) {
        let offDiag = 0
        for (let j = 0; j < k; j += 1) {
          if (j !== i) offDiag += Sigma[i][j] * z[j]
        }
        const nextZi = Sigma[i][i] > 0 ? Math.max(0, (e[i] - offDiag) / Sigma[i][i]) : 0
        maxDiff = Math.max(maxDiff, Math.abs(nextZi - z[i]))
        z[i] = nextZi
      }
      if (maxDiff < 1e-15) break
    }
    bestZ = z
  }

  const sumZ = bestZ.reduce((s, v) => s + v, 0)
  if (!(sumZ > 0)) {
    return { z: new Array(k).fill(0), weights: new Array(k).fill(0), kktResidual: 0, sharpeRatio: 0 }
  }
  const weights = bestZ.map((v) => v / sumZ)
  let portMean = 0
  let portVar = 0
  for (let i = 0; i < k; i += 1) {
    portMean += weights[i] * e[i]
    for (let j = 0; j < k; j += 1) portVar += weights[i] * Sigma[i][j] * weights[j]
  }
  const sharpeRatio = portVar > 0 ? portMean / Math.sqrt(portVar) : 0
  const kktResidual = computeKktResidual(Sigma, e, bestZ)
  return { z: bestZ, weights, kktResidual, sharpeRatio }
}

export function buildNestedStoppingDistribution(orderedRungs) {
  const d = orderedRungs.length
  if (d === 0) return { fillProbs: [], means: [], conditionalWinProbs: [], covariance: [] }

  // Enforce monotone nested fill probabilities 1 >= p_1 >= p_2 >= ... >= p_d >= 0
  // and monotone unconditional win mass w_1 >= w_2 >= ... >= w_d >= 0 (F_{r+1} subset F_r):
  // In exact diffusion (tox === 1), p_r * u_r - p_{r+1} * u_{r+1} === p_r - p_{r+1} => shellWinProb === 1.
  const p = new Float64Array(d)
  const qTarget = new Float64Array(d)
  const winMass = new Float64Array(d)
  for (let r = 0; r < d; r += 1) {
    const rawP = Math.max(0, Math.min(1, orderedRungs[r].rawFillProb))
    p[r] = r === 0 ? rawP : Math.min(p[r - 1], rawP)
    qTarget[r] = Math.max(0, Math.min(1, orderedRungs[r].uWin * orderedRungs[r].toxicFactor))
  }
  for (let r = d - 1; r >= 0; r -= 1) {
    const rawMass = p[r] * qTarget[r]
    const lowerBound = r + 1 < d ? winMass[r + 1] : 0
    const upperBound = (r + 1 < d ? winMass[r + 1] : 0) + (p[r] - (r + 1 < d ? p[r + 1] : 0))
    winMass[r] = Math.max(lowerBound, Math.min(upperBound, rawMass))
  }

  const outcomes = [{ prob: Math.max(0, 1 - p[0]), payoffs: new Float64Array(d) }]
  for (let r = 0; r < d; r += 1) {
    const nextP = r + 1 < d ? p[r + 1] : 0
    const nextWinMass = r + 1 < d ? winMass[r + 1] : 0
    const dp = Math.max(0, p[r] - nextP)
    const shellWinProb = dp > 1e-15 ? Math.max(0, Math.min(1, (winMass[r] - nextWinMass) / dp)) : qTarget[r]
    const winPayoffs = new Float64Array(d)
    const lossPayoffs = new Float64Array(d)
    for (let j = 0; j <= r; j += 1) {
      winPayoffs[j] = orderedRungs[j].rNet
      lossPayoffs[j] = -orderedRungs[j].lNet
    }
    outcomes.push({ prob: dp * shellWinProb, payoffs: winPayoffs })
    outcomes.push({ prob: dp * (1 - shellWinProb), payoffs: lossPayoffs })
  }

  let probSum = 0
  for (const o of outcomes) probSum += o.prob
  if (probSum > 0) {
    for (const o of outcomes) o.prob /= probSum
  }

  const means = new Array(d).fill(0)
  const winProbMass = new Array(d).fill(0)
  for (let s = 1; s < outcomes.length; s += 1) {
    const isWinOutcome = s % 2 === 1
    const r = Math.floor((s - 1) / 2)
    const w = outcomes[s].prob
    for (let j = 0; j <= r; j += 1) {
      means[j] += w * outcomes[s].payoffs[j]
      if (isWinOutcome) winProbMass[j] += w
    }
  }

  const conditionalWinProbs = orderedRungs.map((item, j) =>
    p[j] > 1e-15
      ? Math.max(0, Math.min(1, winProbMass[j] / p[j]))
      : Math.max(0, Math.min(1, item.uWin * item.toxicFactor)),
  )

  const covariance = Array.from({ length: d }, () => new Array(d).fill(0))
  for (const o of outcomes) {
    if (o.prob <= 0) continue
    for (let i = 0; i < d; i += 1) {
      const di = o.payoffs[i] - means[i]
      for (let j = i; j < d; j += 1) {
        covariance[i][j] += o.prob * di * (o.payoffs[j] - means[j])
      }
    }
  }
  for (let i = 0; i < d; i += 1) {
    covariance[i][i] = Math.max(0, covariance[i][i])
    for (let j = i + 1; j < d; j += 1) {
      covariance[j][i] = covariance[i][j]
    }
  }

  return { fillProbs: Array.from(p), means, conditionalWinProbs, covariance }
}
