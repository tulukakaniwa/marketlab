import { estimateCausalFactorModel, solveWoodburyPrecision } from './lowRankPrecision.js'

const isFiniteNum = (v) => Number.isFinite(v)
const isPos = (v) => Number.isFinite(v) && v > 0

function normalizePanel(returnsMatrix, symbolList) {
  if (!Array.isArray(returnsMatrix) || returnsMatrix.length === 0) return null
  return returnsMatrix.map((item, idx) => {
    if (Array.isArray(item)) {
      const sym = Array.isArray(symbolList) && symbolList[idx] ? symbolList[idx] : `A${idx}`
      return { symbol: sym, returns: item }
    }
    const sym = (Array.isArray(symbolList) && symbolList[idx]) || item?.symbol || `A${idx}`
    return { symbol: sym, returns: Array.isArray(item?.returns) ? item.returns : [] }
  })
}

function resolveMarketSlice({ marketReturns, rawSlice, validMasks, M, T, startIdx, resolvedEnd, leaderIndex }) {
  const out = new Array(T).fill(null)
  const hasExt = Array.isArray(marketReturns) || ArrayBuffer.isView(marketReturns)
  const useOffset = hasExt && marketReturns.length > resolvedEnd
  const useDirect = hasExt && !useOffset && marketReturns.length === T

  for (let s = 0; s < T; s += 1) {
    if (useOffset && isFiniteNum(marketReturns[startIdx + s])) {
      out[s] = Number(marketReturns[startIdx + s])
      continue
    }
    if (useDirect && isFiniteNum(marketReturns[s])) {
      out[s] = Number(marketReturns[s])
      continue
    }
    if (Number.isInteger(leaderIndex) && leaderIndex >= 0 && leaderIndex < M && validMasks[leaderIndex][s]) {
      out[s] = rawSlice[leaderIndex][s]
      continue
    }
    let sum = 0
    let cnt = 0
    for (let i = 0; i < M; i += 1) {
      if (validMasks[i][s]) {
        sum += rawSlice[i][s]
        cnt += 1
      }
    }
    out[s] = cnt > 0 ? sum / cnt : null
  }
  return out
}

function resolveMarketVolScale({ sigmaYzMarket, marketRet, startIdx, resolvedEnd, T }) {
  const hasSeries = Array.isArray(sigmaYzMarket) || ArrayBuffer.isView(sigmaYzMarket)
  const perBar = new Array(T).fill(null)
  if (hasSeries) {
    const useOffset = sigmaYzMarket.length > resolvedEnd
    const useDirect = !useOffset && sigmaYzMarket.length === T
    for (let s = 0; s < T; s += 1) {
      const idx = useOffset ? startIdx + s : useDirect ? s : -1
      const v = idx >= 0 ? Number(sigmaYzMarket[idx]) : NaN
      if (isPos(v)) perBar[s] = v
    }
  } else if (isPos(Number(sigmaYzMarket))) {
    perBar.fill(Number(sigmaYzMarket))
  }

  let sum = 0
  let cnt = 0
  for (let s = 0; s < T; s += 1) {
    if (isFiniteNum(marketRet[s])) {
      sum += marketRet[s]
      cnt += 1
    }
  }
  const mean = cnt > 0 ? sum / cnt : 0
  let sse = 0
  for (let s = 0; s < T; s += 1) {
    if (isFiniteNum(marketRet[s])) {
      const d = marketRet[s] - mean
      sse += d * d
    }
  }
  const fallbackVol = cnt > 1 ? Math.sqrt(sse / (cnt - 1)) : 0
  for (let s = 0; s < T; s += 1) {
    if (!isPos(perBar[s])) perBar[s] = fallbackVol
  }
  return perBar
}

function blockDiagF(FBase, fTailVar) {
  const k = FBase.length
  const out = Array.from({ length: k + 1 }, () => new Array(k + 1).fill(0))
  for (let a = 0; a < k; a += 1) {
    for (let b = 0; b < k; b += 1) out[a][b] = FBase[a][b]
  }
  out[k][k] = fTailVar
  return out
}

/**
 * Tail-aware asymmetric Woodbury covariance & precision operator:
 * Extracts downside stress frames (marketReturn < -tailThresholdSigma * sigmaYzMarket)
 * and augments the baseline factor model with downside stress factor loadings (B_tail, F_tail, D_tail)
 * via block-augmented Woodbury so exact matrix identities and SPD hold to machine precision.
 */
export function solveTailAwareWoodburyPrecision({
  returnsMatrix = [],
  symbolList = null,
  marketReturns = null,
  sigmaYzMarket = null,
  tailThresholdSigma = 1.0,
  shrinkage = 0.1,
  lookback = 60,
  endIndex = null,
  maxRank = 2,
  leaderIndex = null,
  tailWeight = 0.5,
  minTailFrames = 3,
  minSamples = 5,
  minIdioVar = 1e-8,
  minFactorVar = 1e-10,
} = {}) {
  const panel = normalizePanel(returnsMatrix, symbolList)
  if (!panel) return null
  const baseModel = estimateCausalFactorModel(panel, {
    endIndex,
    lookback,
    maxRank,
    minSamples,
    leaderIndex,
    idioShrinkage: shrinkage,
    minIdioVar,
    minFactorVar,
  })
  if (!baseModel) return null

  const M = baseModel.assetCount
  const T = baseModel.sampleCount
  const resolvedEnd = baseModel.endIndex
  const startIdx = resolvedEnd - T + 1
  const assetSymbols = baseModel.assetBreakdown.map((item) => item.symbol)
  const validMasks = panel.map((p) => Array.from({ length: T }, (_, k) => isFiniteNum(p.returns[startIdx + k])))
  const rawSlice = panel.map((p, i) =>
    Array.from({ length: T }, (_, k) => (validMasks[i][k] ? p.returns[startIdx + k] : 0)),
  )

  const marketRet = resolveMarketSlice({
    marketReturns,
    rawSlice,
    validMasks,
    M,
    T,
    startIdx,
    resolvedEnd,
    leaderIndex,
  })
  const volPerBar = resolveMarketVolScale({ sigmaYzMarket, marketRet, startIdx, resolvedEnd, T })
  const thresholdMult = isPos(Number(tailThresholdSigma)) ? Number(tailThresholdSigma) : 1.0

  const crashIndices = []
  for (let s = 0; s < T; s += 1) {
    if (isFiniteNum(marketRet[s]) && isPos(volPerBar[s]) && marketRet[s] < -thresholdMult * volPerBar[s]) {
      crashIndices.push(s)
    }
  }
  const crashFrameCount = crashIndices.length
  const zeroTailBetaMap = Object.fromEntries(assetSymbols.map((sym) => [sym, 0]))

  if (crashFrameCount === 0) {
    return {
      ...baseModel,
      baseModel,
      B_tail: Array.from({ length: M }, () => [0]),
      F_tail: [[minFactorVar]],
      D_tail: [...baseModel.D],
      tailBetaMap: zeroTailBetaMap,
      crashFrameCount: 0,
      tailFactorVarianceShare: 0,
      penaltyAppliedSymbols: [],
      tailWeight: 0,
    }
  }

  let fTailEnergy = 0
  let fTailSum = 0
  for (const s of crashIndices) {
    fTailEnergy += marketRet[s] * marketRet[s]
    fTailSum += marketRet[s]
  }
  const fTailRawSecondMoment = fTailEnergy / crashFrameCount
  const tailMeanMarketReturn = fTailSum / crashFrameCount

  const normalMeans = rawSlice.map((row, i) => {
    let sum = 0
    let cnt = 0
    for (let s = 0; s < T; s += 1) {
      if (validMasks[i][s]) {
        sum += row[s]
        cnt += 1
      }
    }
    return cnt > 0 ? sum / cnt : 0
  })

  const tailBetas = new Array(M).fill(0)
  const rawTailVars = new Array(M).fill(null)
  for (let i = 0; i < M; i += 1) {
    let num = 0
    let den = 0
    let cnt = 0
    for (const s of crashIndices) {
      if (!validMasks[i][s]) continue
      const rDev = rawSlice[i][s] - normalMeans[i]
      num += rDev * marketRet[s]
      den += marketRet[s] * marketRet[s]
      cnt += 1
    }
    const beta = den > 0 && cnt >= 1 ? num / den : 0
    tailBetas[i] = beta
    if (cnt >= 2) {
      let sse = 0
      for (const s of crashIndices) {
        if (!validMasks[i][s]) continue
        const resid = rawSlice[i][s] - normalMeans[i] - beta * marketRet[s]
        sse += resid * resid
      }
      rawTailVars[i] = sse / (cnt - 1)
    }
  }

  const validTailVars = rawTailVars.filter((v) => v !== null)
  const fallbackTailVar =
    validTailVars.length > 0 ? validTailVars.reduce((a, b) => a + b, 0) / validTailVars.length : null
  const shrink = Math.max(0, Math.min(1, isFiniteNum(shrinkage) ? shrinkage : 0.1))
  const D_tail = baseModel.D.map((dBase, i) => {
    const v = rawTailVars[i] ?? fallbackTailVar ?? dBase
    const blended = (1 - shrink) * v + shrink * (fallbackTailVar ?? dBase)
    return Math.max(minIdioVar, blended)
  })
  const B_tail = tailBetas.map((b) => [b])
  const clampedTailWeight = Math.max(0, Math.min(0.95, isFiniteNum(tailWeight) ? tailWeight : 0.5))
  const minFrames = Math.max(1, Math.floor(Number(minTailFrames) || 3))
  const alpha = clampedTailWeight * Math.min(1, crashFrameCount / minFrames)
  // Exact Law of Total Covariance for 2-regime mixture (1 - alpha)*P_0 + alpha*P_tail:
  // Cov(r) = (1 - alpha)*Sigma_0 + alpha*[D_tail + B_tail * Var(r_m | tail) * B_tail^T] + alpha*(1 - alpha)*B_tail*mu_{m,tail}^2*B_tail^T
  //        = D_aug + (1 - alpha)*B_0 F_0 B_0^T + alpha * [E[r_m^2 | tail] - alpha * E[r_m | tail]^2] * B_tail B_tail^T.
  const fTailExactMixtureVar = Math.max(
    minFactorVar,
    fTailRawSecondMoment - alpha * tailMeanMarketReturn * tailMeanMarketReturn,
  )
  const fTailVar = Math.max(minFactorVar, fTailRawSecondMoment)
  const F_tail = [[fTailVar]]
  const sqrtBase = Math.sqrt(1 - alpha)
  const sqrtTail = Math.sqrt(alpha)

  const B_aug = baseModel.B.map((row, i) => [...row.map((v) => v * sqrtBase), tailBetas[i] * sqrtTail])
  const F_aug = blockDiagF(baseModel.F, fTailExactMixtureVar)
  const D_aug = baseModel.D.map((dBase, i) => Math.max(minIdioVar, (1 - alpha) * dBase + alpha * D_tail[i]))

  const operator = solveWoodburyPrecision({ B: B_aug, F: F_aug, D: D_aug })
  const tailOperator = solveWoodburyPrecision({ B: B_tail, F: F_tail, D: D_tail })
  if (!operator) return null

  const eqWeights = new Array(M).fill(1 / M)
  const eqDecomp = operator.decomposeVariance(eqWeights)
  const tailDecomp = tailOperator ? tailOperator.decomposeVariance(eqWeights) : null
  const tailFactorVarianceShare = tailDecomp?.factorShare ?? 0

  const tailBetaMap = {}
  const penaltyAppliedSymbols = []
  const assetBreakdown = baseModel.assetBreakdown.map((item, i) => {
    const tb = tailBetas[i]
    tailBetaMap[item.symbol] = tb
    const baseLoading1 = Math.abs(item.loadings[0] ?? 0)
    if (tb > 0.5 && (tb > baseLoading1 + 0.15 || tb >= 0.8)) {
      penaltyAppliedSymbols.push(item.symbol)
    }
    const totalVar = eqDecomp.assetTotalVars[i]
    const factorShare = totalVar > 0 ? Math.max(0, totalVar - D_aug[i]) / totalVar : 0
    return {
      ...item,
      loadings: B_aug[i],
      tailBeta: tb,
      idiosyncraticVar: D_aug[i],
      totalVar,
      factorShare,
      rSquared: factorShare,
    }
  })

  return {
    status: 'ready',
    B: B_aug,
    F: F_aug,
    D: D_aug,
    B_tail,
    F_tail,
    D_tail,
    factorNames: [...baseModel.factorNames, 'downside-tail-stress'],
    factorVarianceShare: eqDecomp.factorShare,
    idiosyncraticVarianceShare: eqDecomp.idiosyncraticShare,
    assetBreakdown,
    sampleCount: T,
    assetCount: M,
    rank: baseModel.rank + 1,
    endIndex: resolvedEnd,
    operator,
    tailOperator,
    baseModel,
    tailBetaMap,
    crashFrameCount,
    tailMeanMarketReturn,
    fTailExactMixtureVar,
    tailFactorVarianceShare,
    penaltyAppliedSymbols,
    tailWeight: alpha,
  }
}

export function computeTailAwareWoodburyAdjustment({
  candidateIndex,
  activeWeights = [],
  baseScore = 0,
  tailModel = null,
  candidateSide = 'buy',
  penaltyScale = 0.5,
  tailPenaltyScale = 0.35,
  minMultiplier = 0.1,
} = {}) {
  const unchanged = {
    baseScore: 0,
    adjustedScore: 0,
    overlapCorrelation: 0,
    tailOverlapCorrelation: 0,
    marginalVariance: 0,
    precisionDiag: null,
    penaltyMultiplier: 1,
  }
  if (!isFiniteNum(baseScore) || baseScore <= 0) return unchanged
  const op = tailModel?.operator
  if (
    !op ||
    !Number.isInteger(candidateIndex) ||
    candidateIndex < 0 ||
    candidateIndex >= tailModel.assetCount ||
    activeWeights.length !== tailModel.assetCount
  ) {
    return { ...unchanged, baseScore, adjustedScore: baseScore }
  }

  const sideSign = candidateSide === 'sell' ? -1 : 1
  const covVec = op.applyCovariance(activeWeights)
  const portfolioVol = Math.sqrt(Math.max(0, op.portfolioVariance(activeWeights) ?? 0))
  const candidateVol = Math.sqrt(
    Math.max(0, tailModel.assetBreakdown?.[candidateIndex]?.totalVar ?? tailModel.D?.[candidateIndex] ?? 0),
  )
  const marginalCov = covVec ? covVec[candidateIndex] * sideSign : 0
  const rawCorr = portfolioVol > 1e-12 && candidateVol > 1e-12 ? marginalCov / (portfolioVol * candidateVol) : 0
  const overlapCorrelation = Math.max(-1, Math.min(1, rawCorr))

  let tailOverlapCorrelation = 0
  if (tailModel.tailOperator && tailModel.crashFrameCount > 0) {
    const tOp = tailModel.tailOperator
    const tCovVec = tOp.applyCovariance(activeWeights)
    const tPortVol = Math.sqrt(Math.max(0, tOp.portfolioVariance(activeWeights) ?? 0))
    const tCandVar =
      tOp.decomposeVariance(activeWeights.map((_, idx) => (idx === candidateIndex ? 1 : 0)))?.totalVariance ?? 0
    const tCandVol = Math.sqrt(Math.max(0, tCandVar))
    const tMarg = tCovVec ? tCovVec[candidateIndex] * sideSign : 0
    if (tPortVol > 1e-12 && tCandVol > 1e-12) {
      tailOverlapCorrelation = Math.max(-1, Math.min(1, tMarg / (tPortVol * tCandVol)))
    }
  }

  const safePenalty = Math.max(0, Math.min(1, isFiniteNum(penaltyScale) ? penaltyScale : 0.5))
  const safeTailPenalty = Math.max(0, Math.min(1, isFiniteNum(tailPenaltyScale) ? tailPenaltyScale : 0.35))
  const safeMinMult = Math.max(0.01, Math.min(1, isFiniteNum(minMultiplier) ? minMultiplier : 0.1))
  const penalty = safePenalty * Math.max(0, overlapCorrelation) + safeTailPenalty * Math.max(0, tailOverlapCorrelation)
  const penaltyMultiplier = Math.max(safeMinMult, 1 - penalty)

  return {
    baseScore,
    adjustedScore: baseScore * penaltyMultiplier,
    overlapCorrelation,
    tailOverlapCorrelation,
    marginalVariance: marginalCov,
    precisionDiag: op.precisionDiag[candidateIndex],
    penaltyMultiplier,
  }
}
