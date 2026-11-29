import { extractResonanceWallNodes } from './intradayResonanceNodes.js'

export { extractResonanceWallNodes }

/**
 * Identify overlap resonance between GetDelta.low and below-price LP thick-wall / Options Gamma support walls.
 * Matching tolerance derives from intrinsic GetDelta corridor geometry (or bar volatility / explicit tolerancePct),
 * support walls are strictly constrained <= currentPrice, and LP + Gamma combine via probabilistic union:
 *   S_joint = 1 - (1 - S_LP) * (1 - S_Gamma)
 */
export function analyzeIntradayResonance({
  currentPrice,
  deltaLow,
  deltaHigh = null,
  barVol = null,
  atrPercent = null,
  tolerancePct = null,
  snrScale = 1,
  oddsScale = 1,
  impactOverlay = null,
  lpReport = null,
  optionsReport = null,
  lpOnchain = null,
  lpWalls = null,
  gammaWalls = null,
  source = null,
  rows = null,
  asOfTime = null,
} = {}) {
  const spot = positive(currentPrice)
  const lowBand = positive(deltaLow)
  if (!spot || !lowBand) {
    return emptyResonance('missing-input')
  }

  const extracted = extractResonanceWallNodes({
    impactOverlay,
    lpReport,
    optionsReport,
    lpOnchain,
    lpWalls,
    gammaWalls,
    source,
    rows,
    asOfTime,
  })
  const tol = resolveCorridorTolerancePct({
    tolerancePct,
    deltaLow: lowBand,
    deltaHigh: positive(deltaHigh),
    barVol: positive(barVol),
    atrPercent: positive(atrPercent),
    spot,
  })
  const matchLow = lowBand * (1 - tol)
  const matchHigh = Math.min(spot, lowBand * (1 + tol))

  const matchedNodes = []
  for (const node of extracted.nodes) {
    const isLpKind = node.kind === 'lp' || node.kind === 'lp-tick' || node.kind === 'lp-wall'
    const lower = positive(node.lowerPrice) ?? positive(node.price)
    const upper = positive(node.upperPrice) ?? positive(node.price)
    const price = positive(node.price) ?? (lower && upper ? Math.sqrt(lower * upper) : null)
    if (!price) continue

    const overlaps = isLpKind
      ? lower <= spot && upper >= matchLow && lower <= matchHigh
      : price <= spot && price >= matchLow && price <= matchHigh
    if (!overlaps) continue

    const distance = isLpKind && lowBand >= lower && lowBand <= upper ? 0 : Math.abs(price - lowBand)
    const bandRadius = lowBand * tol
    const proximity = bandRadius > 0 ? clamp(1 - distance / bandRadius, 0, 1) : distance === 0 ? 1 : 0
    const intensity = clamp(Number(node.intensity) || 0, 0, 1)
    const matchScore = intensity * proximity
    if (!(matchScore > 0)) continue

    matchedNodes.push({
      ...node,
      price,
      lowerPrice: lower ?? price,
      upperPrice: upper ?? price,
      proximity,
      matchScore,
      wallCategory: isLpKind ? 'lp' : 'gamma',
    })
  }

  matchedNodes.sort((a, b) => b.matchScore - a.matchScore || a.price - b.price)
  const lpMatches = matchedNodes.filter((n) => n.wallCategory === 'lp')
  const gammaMatches = matchedNodes.filter((n) => n.wallCategory === 'gamma')

  const lpStrength = lpMatches.length ? clamp(Math.max(...lpMatches.map((n) => n.matchScore)), 0, 1) : 0
  const gammaStrength = gammaMatches.length ? clamp(Math.max(...gammaMatches.map((n) => n.matchScore)), 0, 1) : 0
  const resonanceStrength = clamp(1 - (1 - lpStrength) * (1 - gammaStrength), 0, 1)
  const jointMatchCount = matchedNodes.length
  const isDualWallResonance = lpMatches.length > 0 && gammaMatches.length > 0
  const hasResonance = jointMatchCount > 0 && resonanceStrength > 0
  const resonanceTier = !hasResonance
    ? 'none'
    : isDualWallResonance
      ? 'dual-wall'
      : resonanceStrength >= 0.5
        ? 'strong'
        : 'moderate'
  const safeSnrScale = Number.isFinite(snrScale) && snrScale >= 0 ? snrScale : 1
  const safeOddsScale = Number.isFinite(oddsScale) && oddsScale >= 0 ? oddsScale : 1
  const snrBoost = hasResonance ? 1 + safeSnrScale * resonanceStrength : 1
  const oddsBoost = hasResonance ? 1 + safeOddsScale * resonanceStrength : 1

  return {
    status: extracted.nodes.length ? 'ready' : 'no-wall-data',
    hasResonance,
    resonanceTier,
    resonanceStrength,
    lpResonanceStrength: lpStrength,
    gammaResonanceStrength: gammaStrength,
    jointMatchCount,
    isDualWallResonance,
    snrBoost,
    oddsBoost,
    oddsBoostBps: Math.round((oddsBoost - 1) * 10000),
    matchedNodes,
    lpMatches,
    gammaMatches,
    corridor: {
      deltaLow: lowBand,
      deltaHigh: positive(deltaHigh),
      matchLow,
      matchHigh,
      tolerancePct: tol,
    },
    burnNodesCount: extracted.burnNodesCount,
    sourcesUsed: extracted.sourcesUsed,
    claimClass: 'captured-research-resonance',
    executionAuthority: 'none',
  }
}

function resolveCorridorTolerancePct({ tolerancePct, deltaLow, deltaHigh, barVol, atrPercent, spot }) {
  const explicit = positive(tolerancePct)
  if (explicit !== null) return explicit
  if (deltaHigh !== null && deltaHigh > deltaLow) {
    return (deltaHigh - deltaLow) / (2 * deltaLow)
  }
  if (barVol !== null) return barVol
  if (atrPercent !== null) return atrPercent
  if (spot > deltaLow) return (spot - deltaLow) / (2 * deltaLow)
  return 0
}

export function resolveSignalResonance({
  resonanceContext,
  currentPrice,
  deltaLow,
  deltaHigh,
  barVol,
  atrPercent,
  rows,
  asOfTime,
}) {
  if (!resonanceContext) return null
  const hasSource =
    resonanceContext.impactOverlay ||
    resonanceContext.lpReport ||
    resonanceContext.optionsReport ||
    resonanceContext.lpOnchain ||
    resonanceContext.lpWalls ||
    resonanceContext.gammaWalls ||
    (Array.isArray(resonanceContext.impactNodes) && resonanceContext.impactNodes.length > 0)
  if (!hasSource) return null
  return analyzeIntradayResonance({
    currentPrice,
    deltaLow,
    deltaHigh,
    barVol,
    atrPercent,
    impactOverlay:
      resonanceContext.impactOverlay ??
      (Array.isArray(resonanceContext.impactNodes) ? { nodes: resonanceContext.impactNodes } : null),
    lpReport: resonanceContext.lpReport ?? null,
    optionsReport: resonanceContext.optionsReport ?? null,
    lpOnchain: resonanceContext.lpOnchain ?? null,
    lpWalls: resonanceContext.lpWalls ?? null,
    gammaWalls: resonanceContext.gammaWalls ?? null,
    source: resonanceContext.source ?? null,
    rows,
    asOfTime,
  })
}

function emptyResonance(status) {
  return {
    status,
    hasResonance: false,
    resonanceTier: 'none',
    resonanceStrength: 0,
    lpResonanceStrength: 0,
    gammaResonanceStrength: 0,
    jointMatchCount: 0,
    isDualWallResonance: false,
    snrBoost: 1,
    oddsBoost: 1,
    oddsBoostBps: 0,
    matchedNodes: [],
    lpMatches: [],
    gammaMatches: [],
    corridor: null,
    burnNodesCount: 0,
    sourcesUsed: [],
    claimClass: 'captured-research-resonance',
    executionAuthority: 'none',
  }
}

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}
