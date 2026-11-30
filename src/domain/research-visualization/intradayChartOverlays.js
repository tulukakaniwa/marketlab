import { parseBarDateMs } from '../market-data/barDate.js'

/**
 * Pure domain query assembling intraday VelaChart canvas overlay payloads and provenance metadata.
 * Zero Vue, DOM, or fetch dependencies; strictly read-only (`executionAuthority: 'none'`).
 */
export function buildIntradayChartOverlays({
  rows = [],
  microstructure = [],
  chartStrategy = null,
  orderLadderDiagnostics = null,
  intradayResonance = null,
  overlays = {},
  source = null,
} = {}) {
  const safeRows = Array.isArray(rows) ? rows : []
  const safeMicro = Array.isArray(microstructure) ? microstructure : []
  const showSessionVwap = overlays?.sessionVwap !== false
  const showFundingVwap = overlays?.funding8hVwap !== false
  const showMakerLadder = overlays?.makerLadder !== false
  const showResonance = overlays?.resonanceOverlay !== false

  const utc24hVwap = []
  const utc24hUpper = []
  const utc24hLower = []
  const funding8hVwap = []

  if (safeRows.length && safeMicro.length) {
    const count = Math.min(safeRows.length, safeMicro.length)
    for (let i = 0; i < count; i += 1) {
      const row = safeRows[i]
      const micro = safeMicro[i]
      if (!row || !micro) continue
      const ts = Number.isFinite(row.timestamp) ? row.timestamp : parseBarDateMs(row.date)
      if (!Number.isFinite(ts)) continue
      const bucket24h = Math.floor(ts / 86_400_000)
      const bucket8h = Math.floor(ts / 28_800_000)
      if (showSessionVwap) {
        if (positive(micro.utc24hVwap)) {
          utc24hVwap.push({ date: row.date, timestamp: ts, value: micro.utc24hVwap, bucket: bucket24h })
        }
        const upper = positive(micro.utc24hUpper)
        const lower = positive(micro.utc24hLower)
        if (upper !== null && lower !== null) {
          utc24hUpper.push({ date: row.date, timestamp: ts, value: upper, bucket: bucket24h })
          utc24hLower.push({ date: row.date, timestamp: ts, value: lower, bucket: bucket24h })
        }
      }
      if (showFundingVwap && positive(micro.funding8hVwap)) {
        funding8hVwap.push({ date: row.date, timestamp: ts, value: micro.funding8hVwap, bucket: bucket8h })
      }
    }
  }

  const diagOrders = Array.isArray(orderLadderDiagnostics?.orders) ? orderLadderDiagnostics.orders : []
  const strategyRungs =
    Array.isArray(chartStrategy?.latestSignal?.rungs) && chartStrategy.latestSignal.rungs.length
      ? chartStrategy.latestSignal.rungs
      : Array.isArray(chartStrategy?.diagnostics?.rungs) && chartStrategy.diagnostics.rungs.length
        ? chartStrategy.diagnostics.rungs
        : []

  const activeSide =
    chartStrategy?.latestSignal?.side ?? chartStrategy?.diagnostics?.side ?? orderLadderDiagnostics?.side ?? 'buy'
  let makerRungs = []
  if (showMakerLadder) {
    if (strategyRungs.length) {
      makerRungs = strategyRungs
        .map((rung, idx) => {
          const price = positive(rung.limitPrice) ?? positive(rung.price) ?? positive(rung.sqrtPrice)
          if (!price) return null
          const diagMatch = diagOrders[idx]
          const prob =
            finiteOrNull(rung.fillBeforeTargetProb) ??
            finiteOrNull(diagMatch?.sqrtPassage?.fillBeforeTargetProb) ??
            finiteOrNull(diagMatch?.fillBeforeTargetProb)
          const rawWeight = finiteOrNull(rung.weight) ?? finiteOrNull(rung.makerWeight)
          const weight = rawWeight !== null ? rawWeight : 1 / strategyRungs.length
          const side = rung.side ?? activeSide
          const blocked = Boolean(rung.blocked) || weight <= 0
          return {
            index: idx,
            side,
            price,
            weight,
            blocked,
            fillBeforeTargetProb: prob,
            conditionalWinProb: finiteOrNull(rung.conditionalWinProb),
            netMarginalExpectation: finiteOrNull(rung.netMarginalExpectation),
            role: rung.role ?? `√P-${idx + 1}`,
            label: blocked ? `L${idx + 1} 0%` : `L${idx + 1} ${(weight * 100).toFixed(0)}%`,
          }
        })
        .filter(Boolean)
    } else if (diagOrders.length) {
      makerRungs = diagOrders
        .map((order, idx) => {
          const price = positive(order.sqrtPrice) ?? positive(order.arithmeticPrice)
          if (!price) return null
          const rawWeight = finiteOrNull(order.weight) ?? finiteOrNull(order.makerWeight)
          const weight = rawWeight !== null ? rawWeight : 1 / diagOrders.length
          const prob = finiteOrNull(order.sqrtPassage?.fillBeforeTargetProb) ?? finiteOrNull(order.fillBeforeTargetProb)
          const side = order.side ?? activeSide
          const blocked = Boolean(order.blocked) || weight <= 0
          return {
            index: idx,
            side,
            price,
            weight,
            blocked,
            fillBeforeTargetProb: prob,
            conditionalWinProb: finiteOrNull(order.conditionalWinProb),
            netMarginalExpectation: finiteOrNull(order.netMarginalExpectation),
            role: order.role ?? `√P-${idx + 1}`,
            label: blocked ? `L${idx + 1} 0%` : `L${idx + 1} ${(weight * 100).toFixed(0)}%`,
          }
        })
        .filter(Boolean)
    }
  }
  const stopPrice = positive(chartStrategy?.latestSignal?.stopPrice) ?? positive(chartStrategy?.diagnostics?.stopPrice)
  const targetPrice =
    positive(chartStrategy?.latestSignal?.targetPrice) ?? positive(chartStrategy?.diagnostics?.targetPrice)
  const stopLine = stopPrice
    ? { price: stopPrice, side: activeSide, label: activeSide === 'sell' ? '空头止损' : '多头止损' }
    : null
  const targetLine = targetPrice
    ? { price: targetPrice, side: activeSide, label: activeSide === 'sell' ? '空头止盈' : '多头止盈' }
    : null

  const rawResonance = chartStrategy?.resonance ?? chartStrategy?.diagnostics?.resonance ?? intradayResonance ?? null
  const resonanceZone =
    showResonance && rawResonance && (rawResonance.corridor || rawResonance.hasResonance)
      ? {
          status: rawResonance.status ?? 'ready',
          hasResonance: Boolean(rawResonance.hasResonance),
          resonanceTier: rawResonance.resonanceTier ?? 'none',
          resonanceStrength: finiteOrNull(rawResonance.resonanceStrength) ?? 0,
          oddsBoost: finiteOrNull(rawResonance.oddsBoost) ?? 1,
          snrBoost: finiteOrNull(rawResonance.snrBoost) ?? 1,
          corridor: rawResonance.corridor ?? null,
          matchedNodes: Array.isArray(rawResonance.matchedNodes) ? rawResonance.matchedNodes.slice(0, 6) : [],
          sourcesUsed: Array.isArray(rawResonance.sourcesUsed) ? rawResonance.sourcesUsed : [],
        }
      : null

  const dataMode =
    source?.mode === 'live' ? 'live' : source?.mode === 'fallback' || source?.fallbackReason ? 'fallback' : 'static'

  return {
    utc24hVwap,
    utc24hUpper,
    utc24hLower,
    funding8hVwap,
    makerRungs,
    stopLine,
    targetLine,
    activeSide,
    resonanceZone,
    provenance: {
      dataMode,
      spotSource: source?.spotSource ?? null,
      perpSource: source?.perpSource ?? null,
      claimClass: 'research-only',
      proxyBasis: 'scenario-proxy',
      executionAuthority: 'none',
      hasSessionVwap: utc24hVwap.length > 0,
      hasFundingVwap: funding8hVwap.length > 0,
      hasMakerRungs: makerRungs.length > 0,
      hasResonance: Boolean(resonanceZone?.hasResonance),
      ladderSource: strategyRungs.length ? 'intraday-signal-sqrt-ladder' : 'order-ladder-diagnostics',
      resonanceSource: resonanceZone?.sourcesUsed?.join('+') || 'exp-delta-corridor-watch',
    },
  }
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function finiteOrNull(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
