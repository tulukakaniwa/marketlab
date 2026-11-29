import { ref, shallowRef } from 'vue'
import { loadMarketCsv } from '../data/generated/market-csv-index.js'
import { normalizeBinanceKlines, parseCsvText } from '../domain/market-data/ohlcv.js'
import { inferTdpy, resolveBarsPerYear } from '../domain/market-data/tdpy.js'
import { ROTATION_PRESETS, evaluatePortfolioRotation } from '../domain/strategy-planning/portfolioRotationEngine.js'
import { fetchBinanceSpotKlines, isValidBinanceUsdtSymbol } from '../infrastructure/market-data/binancePublicClient.js'

/**
 * Command-driven async ViewModel for Cross-Asset & Intraday Crypto Portfolio Rotation.
 * Never executes unbounded multi-asset history scans inside a synchronous computed property.
 */
export function usePortfolioRotation(allSamplesRef) {
  const parsedRowsCache = new Map()
  const open = ref(false)
  const visited = ref(false)
  const running = ref(false)
  const error = ref('')
  const presetId = ref(ROTATION_PRESETS[0].id)
  const maxSlots = ref(5)
  const useMakerLadder = ref(true)
  const result = shallowRef(null)
  let runTicket = 0

  async function openRotation() {
    visited.value = true
    open.value = true
    if (!result.value && !running.value) {
      await runRotation()
    }
  }

  function closeRotation() {
    open.value = false
  }

  async function setPreset(nextPresetId) {
    if (!ROTATION_PRESETS.some((p) => p.id === nextPresetId)) return
    presetId.value = nextPresetId
    await runRotation()
  }

  async function setMaxSlots(nextSlots) {
    maxSlots.value = Math.max(2, Math.min(8, Number(nextSlots) || 5))
    await runRotation()
  }

  async function toggleMakerLadder() {
    useMakerLadder.value = !useMakerLadder.value
    await runRotation()
  }

  async function runRotation() {
    const ticket = ++runTicket
    running.value = true
    error.value = ''
    try {
      const preset = ROTATION_PRESETS.find((p) => p.id === presetId.value) ?? ROTATION_PRESETS[0]
      const interval = preset.interval ?? '1d'
      const sampleLookup = new Map((allSamplesRef.value ?? []).map((s) => [s.symbol, s]))
      // Yield one macrotask so loading state paints cleanly before CPU work
      await new Promise((resolve) => setTimeout(resolve, 16))
      if (ticket !== runTicket) return

      const universe = []
      for (const symbol of preset.symbols) {
        const meta = sampleLookup.get(symbol) ?? fallbackSampleMeta(symbol, preset.market)
        const rows = await loadRowsForSample(meta, interval, parsedRowsCache)
        if (ticket !== runTicket) return
        if (!rows.length) continue
        const barsMeta = resolveBarsPerYear({ sample: { ...meta, symbol }, interval })
        const tdpy = barsMeta.tradingDaysPerYear ?? inferTdpy(meta).value
        universe.push({
          symbol,
          label: meta.label ?? symbol,
          market: meta.market ?? preset.market ?? '',
          interval,
          tradingDaysPerYear: tdpy,
          barsPerYear: preset.barsPerYear ?? barsMeta.barsPerYear,
          rows,
        })
      }

      if (ticket !== runTicket) return
      result.value = evaluatePortfolioRotation({
        universe,
        maxSlots: maxSlots.value,
        useMakerLadder: useMakerLadder.value,
        feeRate: 0.001,
      })
    } catch (err) {
      if (ticket === runTicket) {
        error.value = err?.message || '组合轮动计算失败'
      }
    } finally {
      if (ticket === runTicket) running.value = false
    }
  }

  return {
    open,
    visited,
    running,
    error,
    presets: ROTATION_PRESETS,
    presetId,
    maxSlots,
    useMakerLadder,
    result,
    openRotation,
    closeRotation,
    setPreset,
    setMaxSlots,
    toggleMakerLadder,
    runRotation,
  }
}

async function loadRowsForSample(sample, interval, cache) {
  const cacheKey = `${sample.symbol}:${interval}`
  if (cache.has(cacheKey)) return cache.get(cacheKey)

  let rows = []
  if (interval === '1d') {
    const url = sample.url ?? `/data/${sample.symbol.replace('.', '_')}-1d.csv`
    let text = await loadMarketCsv(url)
    if (text === null && typeof fetch === 'function') {
      const res = await fetch(url).catch(() => null)
      if (res?.ok) text = await res.text()
    }
    if (text) rows = parseCsvText(text, { interval: '1d' })
  } else {
    const intradayUrl = `/data/crypto-intraday/${sample.symbol}-${interval}.json`
    if (typeof fetch === 'function') {
      const res = await fetch(intradayUrl).catch(() => null)
      if (res?.ok) {
        const rawText = await res.text()
        rows = parseIntradayPayloadText(rawText, interval)
      }
    }
    if (!rows.length && isValidBinanceUsdtSymbol(sample.symbol)) {
      const live = await fetchBinanceSpotKlines({ symbol: sample.symbol, interval, limit: 300 }).catch(() => null)
      if (Array.isArray(live?.rows)) rows = live.rows
    }
  }

  if (rows.length) cache.set(cacheKey, rows)
  return rows
}

function parseIntradayPayloadText(rawText, interval) {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) return []
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed?.bars)) return parsed.bars
      if (Array.isArray(parsed)) return normalizeBinanceKlines(parsed, { interval })
    } catch {
      return parseCsvText(trimmed, { interval })
    }
  }
  return parseCsvText(trimmed, { interval })
}

function fallbackSampleMeta(symbol, marketOverride = '') {
  const isCrypto = symbol.endsWith('USDT')
  const isHk = symbol.endsWith('.HK')
  const isCn = /^[0-9]{6}$/.test(symbol)
  return {
    symbol,
    label: symbol,
    market: marketOverride || (isCrypto ? '加密' : isHk ? '港股' : isCn ? 'A股' : '美股'),
    url: `/data/${symbol.replace('.', '_')}-1d.csv`,
  }
}
