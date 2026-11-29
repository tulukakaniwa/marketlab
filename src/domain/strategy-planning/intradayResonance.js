import { buildLpChartNodes, buildOptionsChartNodes } from '../market-impact/impactChartNodes.js'
import { buildImpactChartOverlay } from '../market-impact/impactChartOverlay.js'
import { chartIdentity, instant } from '../market-impact/impactChartTime.js'

/**
 * Collect normalized LP thick-wall and Options Gamma-wall candidates from any available
 * market-impact / on-chain / generic crypto research source while filtering out Burn removals,
 * enforcing asset-identity isolation, snapshot availability, and option contract expiry.
 */
export function extractResonanceWallNodes({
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
  const nodes = []
  const sourcesUsed = []
  let burnNodesCount = 0

  const resolvedOverlay =
    impactOverlay ??
    (lpReport || optionsReport
      ? Array.isArray(rows) && rows.length > 0 && source
        ? buildImpactChartOverlay({ lp: lpReport, options: optionsReport, source, rows })
        : null
      : null)

  const explicitAsOf = asOfTime !== null && asOfTime !== undefined
  const overlayCompletedMs = Array.isArray(resolvedOverlay?.path)
    ? instant(resolvedOverlay.path.at(-1)?.completedAt)
    : null
  const asOfMs = explicitAsOf
    ? instant(asOfTime)
    : (overlayCompletedMs ?? instant(lpReport?.availableAt ?? optionsReport?.summary?.availableAt))

  const gammaWeightByStrike = buildOptionsGammaStrikeMap(optionsReport, asOfMs)
  if (resolvedOverlay) {
    const rawOverlayNodes = Array.isArray(resolvedOverlay.path)
      ? (resolvedOverlay.path.at(-1)?.nodes ?? [])
      : Array.isArray(resolvedOverlay.nodes)
        ? resolvedOverlay.nodes
        : []
    const enriched = enrichOverlayNodes(rawOverlayNodes, gammaWeightByStrike, asOfMs)
    burnNodesCount += enriched.burnNodesCount
    if (enriched.nodes.length) {
      nodes.push(...enriched.nodes)
      sourcesUsed.push('impact-chart-overlay')
    }
  } else if (lpReport || optionsReport) {
    const identity = chartIdentity(source)
    const identityValid = !identity.reason && ['USD', 'USDC', 'USDT'].includes(identity.quoteCurrency)
    if (identityValid && asOfMs !== null) {
      if (lpReport && ['verified', 'ready', 'partial'].includes(lpReport.status)) {
        const lpAvailableMs = instant(lpReport.availableAt)
        if (lpAvailableMs !== null && lpAvailableMs <= asOfMs) {
          const lpNodes = buildLpChartNodes(lpReport, asOfMs).nodes ?? []
          const mintNodes = []
          for (const node of lpNodes) {
            if (node.action === 'Burn') {
              burnNodesCount += 1
              continue
            }
            mintNodes.push({ ...node, kind: 'lp', sourceKind: 'lp' })
          }
          const normalizedLp = normalizeNodeIntensities(mintNodes, (n) => Number(n.rawValue))
          if (normalizedLp.length) {
            nodes.push(...normalizedLp)
            sourcesUsed.push('eth-lp-research')
          }
        }
      }
      if (optionsReport && ['verified', 'ready', 'partial'].includes(optionsReport.status)) {
        const optAvailableMs = instant(optionsReport.summary?.availableAt)
        if (optAvailableMs !== null && optAvailableMs <= asOfMs) {
          const rawOptNodes = (buildOptionsChartNodes(optionsReport, asOfMs).nodes ?? []).filter(
            (n) => n.expiryMs === undefined || n.expiryMs > asOfMs,
          )
          const strikeAgg = aggregateOptionsStrikeNodes(rawOptNodes, gammaWeightByStrike)
          if (strikeAgg.length) {
            nodes.push(...strikeAgg)
            sourcesUsed.push('eth-options-research')
          }
        }
      }
    }
  }

  if (Array.isArray(lpOnchain?.ticks) && lpOnchain.ticks.length > 0 && lpOnchain.hasTickLiquidity !== false) {
    const validTicks = lpOnchain.ticks
      .map((tick, idx) => {
        const lower = positive(tick?.lowerPrice)
        const upper = positive(tick?.upperPrice)
        const liq = positive(Number(tick?.liquidityGross ?? tick?.liquidity ?? tick?.liquidityNet))
        if (!lower || !upper || upper <= lower || !liq) return null
        return {
          id: `lp-tick:${idx}:${lower}:${upper}`,
          label: tick?.label ?? '链上 Tick 流动性墙',
          kind: 'lp-tick',
          sourceKind: 'lp-tick',
          price: Math.sqrt(lower * upper),
          lowerPrice: lower,
          upperPrice: upper,
          rawValue: liq,
        }
      })
      .filter(Boolean)
    const normalizedTicks = normalizeNodeIntensities(validTicks, (n) => n.rawValue)
    if (normalizedTicks.length) {
      nodes.push(...normalizedTicks)
      sourcesUsed.push('lp-onchain-ticks')
    }
  }

  if (Array.isArray(lpWalls) && lpWalls.length > 0) {
    const normalized = normalizeGenericWalls(lpWalls, 'lp-wall')
    if (normalized.length) {
      nodes.push(...normalized)
      sourcesUsed.push('generic-lp-walls')
    }
  }

  if (Array.isArray(gammaWalls) && gammaWalls.length > 0) {
    const normalized = normalizeGenericWalls(gammaWalls, 'options-gamma')
    if (normalized.length) {
      nodes.push(...normalized)
      sourcesUsed.push('generic-gamma-walls')
    }
  }

  return {
    nodes,
    burnNodesCount,
    sourcesUsed: [...new Set(sourcesUsed)],
  }
}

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

function enrichOverlayNodes(rawNodes, gammaWeightByStrike, asOfMs) {
  let burnNodesCount = 0
  const filtered = []
  let maxGamma = 0
  const hasAsOf = Number.isFinite(asOfMs)
  for (const node of rawNodes) {
    if (node.kind === 'lp' && node.action === 'Burn') {
      burnNodesCount += 1
      continue
    }
    if (node.kind === 'options') {
      if (hasAsOf && node.expiryMs !== undefined && node.expiryMs <= asOfMs) continue
      const gw = gammaWeightByStrike.get(node.price) ?? 0
      if (gw > maxGamma) maxGamma = gw
    }
    filtered.push(node)
  }
  const nodes = filtered.map((node) => {
    if (node.kind === 'options' && maxGamma > 0) {
      const gw = gammaWeightByStrike.get(node.price) ?? 0
      if (gw > 0) return { ...node, gammaWeight: gw, intensity: gw / maxGamma }
    }
    return node
  })
  return { nodes, burnNodesCount }
}

function buildOptionsGammaStrikeMap(optionsReport, asOfMs = null) {
  const map = new Map()
  if (!Array.isArray(optionsReport?.tradeRows)) return map
  const hasAsOf = Number.isFinite(asOfMs)
  if (hasAsOf && optionsReport?.summary?.availableAt !== undefined) {
    const availMs = instant(optionsReport.summary.availableAt)
    if (availMs === null || availMs > asOfMs) return map
  }
  const contracts = new Map()
  for (let idx = 0; idx < optionsReport.tradeRows.length; idx += 1) {
    const row = optionsReport.tradeRows[idx]
    if (row?.quality !== 'ready' || row?.observedTradeValid !== true) continue
    const expiryMs = instant(row?.expiry)
    const tradeMs = instant(row?.tradeTime)
    const tickerMs = instant(row?.tickerTime)
    if (hasAsOf) {
      if (expiryMs === null || expiryMs <= asOfMs) continue
      if (tradeMs !== null && tradeMs > asOfMs) continue
      if (tickerMs !== null && tickerMs > asOfMs) continue
    }
    const strike = positive(row?.strikePriceUsd)
    const oi = Number(row?.openInterestEth)
    const gamma = Math.abs(Number(row?.greeks?.gamma))
    if (!strike || !Number.isFinite(oi) || oi <= 0 || !Number.isFinite(gamma) || gamma <= 0) continue
    const key = row?.instrumentName || row?.id || `${strike}:${row?.expiry ?? idx}`
    const prev = contracts.get(key)
    const orderTs = tradeMs ?? tickerMs ?? idx
    if (!prev || orderTs >= prev.orderTs) {
      contracts.set(key, { strike, oi, gamma, orderTs })
    }
  }
  for (const contract of contracts.values()) {
    map.set(contract.strike, (map.get(contract.strike) ?? 0) + contract.oi * contract.gamma)
  }
  return map
}

function aggregateOptionsStrikeNodes(rawOptNodes, gammaWeightByStrike) {
  const strikes = new Map()
  for (const node of rawOptNodes) {
    const existing = strikes.get(node.price) ?? { ...node, kind: 'options', sourceKind: 'options', rawValue: 0 }
    existing.rawValue += Number(node.rawValue) || 0
    strikes.set(node.price, existing)
  }
  const list = [...strikes.values()].map((node) => ({
    ...node,
    gammaWeight: gammaWeightByStrike.get(node.price) ?? null,
  }))
  const useGamma = list.some((n) => Number.isFinite(n.gammaWeight) && n.gammaWeight > 0)
  return normalizeNodeIntensities(list, (n) => (useGamma ? (n.gammaWeight ?? 0) : n.rawValue))
}

function normalizeGenericWalls(walls, kind) {
  const items = walls
    .map((wall, idx) => {
      const lower = positive(wall?.lowerPrice)
      const upper = positive(wall?.upperPrice)
      const price = positive(wall?.price) ?? (lower && upper ? Math.sqrt(lower * upper) : null)
      if (!price) return null
      const metric =
        positive(wall?.intensity) ??
        positive(wall?.gammaWeight) ??
        positive(Math.abs(Number(wall?.gamma) || 0) * (Number(wall?.openInterest) || 1)) ??
        positive(wall?.liquidity) ??
        positive(wall?.openInterest) ??
        1
      return {
        id: wall?.id ?? `${kind}:${idx}:${price}`,
        label: wall?.label ?? (kind === 'lp-wall' ? 'LP 流动性墙' : '期权 Gamma 墙'),
        kind,
        sourceKind: kind,
        price,
        lowerPrice: lower ?? price,
        upperPrice: upper ?? price,
        rawValue: metric,
        explicitIntensity: positive(wall?.intensity),
      }
    })
    .filter(Boolean)
  const hasExplicit = items.some((n) => n.explicitIntensity !== null)
  if (hasExplicit) {
    return items.map((n) => ({ ...n, intensity: clamp(n.explicitIntensity ?? 0, 0, 1) }))
  }
  return normalizeNodeIntensities(items, (n) => n.rawValue)
}

function normalizeNodeIntensities(nodes, metricFn) {
  const values = nodes.map((n) => Number(metricFn(n))).filter((v) => Number.isFinite(v) && v > 0)
  if (!values.length) return []
  const maxVal = Math.max(...values)
  return nodes
    .map((n) => ({ ...n, intensity: clamp((Number(metricFn(n)) || 0) / maxVal, 0, 1) }))
    .filter((n) => n.intensity > 0)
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
