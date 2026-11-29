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

  const explicitAsOf = asOfTime !== null && asOfTime !== undefined
  const explicitAsOfMs = explicitAsOf ? instant(asOfTime) : null
  if (explicitAsOf && explicitAsOfMs === null) {
    return { nodes: [], burnNodesCount: 0, sourcesUsed: [] }
  }

  const resolvedOverlay =
    impactOverlay ??
    (lpReport || optionsReport
      ? Array.isArray(rows) && rows.length > 0 && source
        ? buildImpactChartOverlay({ lp: lpReport, options: optionsReport, source, rows })
        : null
      : null)

  const selectedOverlayPoint = selectOverlayPointAsOf(resolvedOverlay, explicitAsOf, explicitAsOfMs)
  const overlayCompletedMs = selectedOverlayPoint ? instant(selectedOverlayPoint.completedAt) : null
  const asOfMs = explicitAsOf
    ? explicitAsOfMs
    : (overlayCompletedMs ?? instant(lpReport?.availableAt ?? optionsReport?.summary?.availableAt))

  const gammaWeightByStrike = buildOptionsGammaStrikeMap(optionsReport, asOfMs)
  if (resolvedOverlay) {
    const rawOverlayNodes = Array.isArray(resolvedOverlay.path)
      ? (selectedOverlayPoint?.nodes ?? [])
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

function selectOverlayPointAsOf(resolvedOverlay, explicitAsOf, explicitAsOfMs) {
  if (!Array.isArray(resolvedOverlay?.path) || !resolvedOverlay.path.length) return null
  if (!explicitAsOf) return resolvedOverlay.path.at(-1) ?? null
  for (let i = resolvedOverlay.path.length - 1; i >= 0; i -= 1) {
    const pt = resolvedOverlay.path[i]
    const completedMs = instant(pt?.completedAt)
    if (completedMs !== null && completedMs <= explicitAsOfMs) {
      return pt
    }
  }
  return null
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
    if (hasAsOf && node.availableAt !== undefined && node.availableAt !== null) {
      const availMs = instant(node.availableAt)
      if (availMs === null || availMs > asOfMs) continue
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

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}
