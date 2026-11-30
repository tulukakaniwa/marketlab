import { loadMarketCsv } from '../data/generated/market-csv-index.js'
import { STRESS_SHOCK_PRESETS, solveBandGizmoInversion } from '../domain/formula-research/formulaStudioQuery.js'
import { normalizeBinanceKlines, parseCsvText } from '../domain/market-data/ohlcv.js'
import { CRYPTO_MAJOR_SYMBOLS } from '../domain/strategy-planning/portfolioRotationPresets.js'

export async function loadPeerUniverseForStudio(activeSymbol, interval, cache) {
  const symbols = CRYPTO_MAJOR_SYMBOLS.filter((s) => s !== activeSymbol).slice(0, 8)
  const loaded = await Promise.all(
    symbols.map(async (sym) => {
      const rows = await fetchStaticSymbolRows(sym, interval, cache)
      return rows.length >= 5 ? { symbol: sym, rows } : null
    }),
  )
  return loaded.filter(Boolean)
}

async function fetchStaticSymbolRows(symbol, interval, cache) {
  const safeInterval = ['5m', '15m', '1h', '4h', '1d'].includes(interval) ? interval : '15m'
  const key = `${symbol}:${safeInterval}`
  if (cache.has(key)) return cache.get(key)

  let rows = []
  if (safeInterval === '1d') {
    const text = await loadMarketCsv(`/data/${symbol.replace('.', '_')}-1d.csv`)
    if (text) rows = parseCsvText(text, { interval: '1d' })
  } else if (typeof fetch === 'function') {
    const candidates = [
      { url: `/data/crypto-intraday/${symbol}-${safeInterval}.json`, intv: safeInterval },
      ...(safeInterval !== '15m' ? [{ url: `/data/crypto-intraday/${symbol}-15m.json`, intv: '15m' }] : []),
    ]
    for (const c of candidates) {
      const res = await fetch(c.url).catch(() => null)
      if (!res?.ok || typeof res.text !== 'function') continue
      const text = await res.text().catch(() => '')
      if (!text) continue
      try {
        const parsed = JSON.parse(text)
        if (Array.isArray(parsed?.bars)) rows = parsed.bars
        else if (Array.isArray(parsed)) rows = normalizeBinanceKlines(parsed, { interval: c.intv })
      } catch {
        rows = parseCsvText(text, { interval: c.intv })
      }
      if (rows.length) break
    }
  }
  if (rows.length) cache.set(key, rows)
  return rows
}

export function applyGizmoDragToStudioState({
  payload,
  activeFrame,
  surface3d,
  annualBars,
  tuning,
  stopPriceOverride,
  targetPriceOverride,
}) {
  if (!payload || !(payload.price > 0) || !activeFrame) return false
  const { handleId, price } = payload
  if (handleId === 'stop') {
    stopPriceOverride.value = price
    return true
  }
  if (handleId === 'target') {
    targetPriceOverride.value = price
    return true
  }
  if ((handleId === 'band-low' || handleId === 'band-high') && surface3d?.deltaBand?.long) {
    const baseIv = Math.max(1e-4, Number(activeFrame.yangZhangAnnualVol ?? activeFrame.annualVol) || 0.35)
    const inv = solveBandGizmoInversion({
      handleId,
      draggedPrice: price,
      anchorPrice: activeFrame.anchorPrice,
      currentBandLow: surface3d.deltaBand.long.low,
      currentBandHigh: surface3d.deltaBand.long.high,
      horizonBars: surface3d.effectiveHorizon ?? activeFrame.horizonBars ?? 6,
      annualBars,
      baseIv,
      feeRate: tuning.arbFriction,
    })
    if (inv && Number.isFinite(inv.ivDelta)) {
      tuning.ivDelta = Math.max(-0.45, Math.min(2.5, Number(inv.ivDelta.toFixed(4))))
      return true
    }
  }
  return false
}

export function applyShockPresetToStudio({ shockId, activeFrame, tuning, stressJumpSigma, activeShockId }) {
  const preset = STRESS_SHOCK_PRESETS.find((p) => p.id === shockId) ?? STRESS_SHOCK_PRESETS[0]
  activeShockId.value = preset.id
  const baseIv = Math.max(1e-4, Number(activeFrame?.yangZhangAnnualVol ?? activeFrame?.annualVol) || 0.35)
  if (preset.id === 'none') {
    tuning.ivDelta = 0
    tuning.fundingCrowdingDelta = 0
    tuning.arbFriction = 0
    tuning.rebalanceCost = 0
    stressJumpSigma.value = 0
    return preset
  }
  tuning.ivDelta = Number(((preset.patch.ivMultiplier - 1) * baseIv).toFixed(4))
  tuning.fundingCrowdingDelta = preset.patch.fundingDelta
  tuning.arbFriction = preset.patch.frictionMultiplier > 1 ? 0.0015 * preset.patch.frictionMultiplier : 0
  tuning.rebalanceCost = preset.patch.frictionMultiplier > 1 ? 0.001 * preset.patch.frictionMultiplier : 0
  stressJumpSigma.value = preset.patch.stressJumpSigma
  return preset
}

export function commitStudioBlueprintToLab({ lab, baseline, activeBarIndex }) {
  if (!lab || !baseline) return null
  if (typeof lab.setCursor === 'function') {
    lab.setCursor(activeBarIndex)
  }
  const entryPrice = Number((baseline.expectedEntryPrice ?? baseline.markPrice ?? 0).toFixed(6))
  const iv = Number((baseline.yangZhangAnnualVol ?? baseline.annualVol ?? 0.35).toFixed(4))
  const deltaSlope = Number((baseline.deltaSlope ?? 0.5).toFixed(4))
  const halfLife = Math.max(4, Math.min(240, Math.round(baseline.halfLifeBars ?? 16)))

  const patch = {
    entryPrice: entryPrice > 0 ? entryPrice : 0,
    iv,
    ivSource: 'manual',
    deltaSlope,
    costHalfLifeBars: halfLife,
    deltaBandMode: 'manual',
  }
  if (typeof lab.patchInput === 'function') {
    lab.patchInput(patch)
  } else if (typeof lab.setInputField === 'function') {
    for (const [k, v] of Object.entries(patch)) lab.setInputField(k, v)
  }
  if (typeof lab.setChartOverlay === 'function') {
    lab.setChartOverlay('priceBands', true)
    lab.setChartOverlay('makerLadder', true)
  }
  if (typeof lab.setChartStrategy === 'function' && (!lab.chartStrategyId || lab.chartStrategyId === 'off')) {
    lab.setChartStrategy('pin-sniper')
  }
  return patch
}
