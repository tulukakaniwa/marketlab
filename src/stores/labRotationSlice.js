import { computed, ref, shallowRef } from 'vue'
import stockIndex from '../data/stock-index.json'
import { loadMarketCsv } from '../data/generated/market-csv-index.js'
import { normalizeBinanceKlines, parseCsvText } from '../domain/market-data/ohlcv.js'
import { inferTdpy, resolveBarsPerYear } from '../domain/market-data/tdpy.js'
import { ROTATION_PRESETS, evaluatePortfolioRotation } from '../domain/strategy-planning/portfolioRotationEngine.js'
import { isIntradayChartStrategyId } from '../domain/strategy-planning/chartStrategyCatalog.js'
import { fetchBinanceSpotKlines, isValidBinanceUsdtSymbol } from '../infrastructure/market-data/binancePublicClient.js'

export function createLabRotationSlice(marketSlice, strategySlice) {
  const parsedRowsCache = new Map()
  const rotationOpen = ref(false)
  const rotationVisited = ref(false)
  const rotationRunning = ref(false)
  const rotationError = ref('')
  const rotationPresetId = ref(ROTATION_PRESETS[0].id)
  const rotationMaxSlots = ref(5)
  const rotationUseMakerLadder = ref(true)
  const rotationResult = shallowRef(null)
  let runTicket = 0

  const allSamples = computed(() => {
    const curated = new Map(marketSlice.marketSamples.map((s) => [s.symbol, s]))
    for (const s of stockIndex) {
      if (!curated.has(s.symbol)) curated.set(s.symbol, s)
    }
    return [...curated.values()]
  })

  async function openPortfolioRotation() {
    rotationVisited.value = true
    rotationOpen.value = true
    if (!rotationResult.value && !rotationRunning.value) {
      await runPortfolioRotation()
    }
  }

  function closePortfolioRotation() {
    rotationOpen.value = false
  }

  async function setRotationPreset(nextPresetId) {
    if (!ROTATION_PRESETS.some((p) => p.id === nextPresetId)) return
    rotationPresetId.value = nextPresetId
    await runPortfolioRotation()
  }

  async function setRotationMaxSlots(nextSlots) {
    rotationMaxSlots.value = Math.max(2, Math.min(8, Number(nextSlots) || 5))
    await runPortfolioRotation()
  }

  async function toggleRotationMakerLadder() {
    rotationUseMakerLadder.value = !rotationUseMakerLadder.value
    await runPortfolioRotation()
  }

  async function runPortfolioRotation() {
    const ticket = ++runTicket
    rotationRunning.value = true
    rotationError.value = ''
    try {
      const preset = ROTATION_PRESETS.find((p) => p.id === rotationPresetId.value) ?? ROTATION_PRESETS[0]
      const interval = preset.interval ?? '1d'
      const sampleLookup = new Map((allSamples.value ?? []).map((s) => [s.symbol, s]))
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
      rotationResult.value = evaluatePortfolioRotation({
        universe,
        maxSlots: rotationMaxSlots.value,
        useMakerLadder: rotationUseMakerLadder.value,
        feeRate: 0.001,
      })
    } catch (err) {
      if (ticket === runTicket) {
        rotationError.value = err?.message || '组合轮动计算失败'
      }
    } finally {
      if (ticket === runTicket) rotationRunning.value = false
    }
  }

  function jumpToRotationSymbol(symbol, { onAfterSuccess } = {}) {
    const presetId = rotationPresetId.value
    const upper = String(symbol ?? '').toUpperCase()
    const isCryptoPreset = presetId === 'crypto-intraday-15m' || presetId === 'crypto-intraday-1h'
    if (isCryptoPreset || upper.endsWith('USDT')) {
      const intv = isCryptoPreset
        ? presetId === 'crypto-intraday-15m'
          ? '15m'
          : '1h'
        : marketSlice.activeInterval.value
      const promote =
        strategySlice.chartStrategyId.value === 'off' ||
        (intv !== '1d') !== isIntradayChartStrategyId(strategySlice.chartStrategyId.value)
      Promise.resolve(marketSlice.loadCustomCryptoPair(upper, intv)).then((res) => {
        if (
          res === null ||
          res?.status === 'error' ||
          marketSlice.source.value?.symbol !== upper ||
          marketSlice.activeInterval.value !== intv
        ) {
          return
        }
        onAfterSuccess?.(`crypto-${upper}-${intv}`)
        if (promote) strategySlice.setChartStrategy(intv === '1d' ? 'lp-carry-hybrid' : 'intraday-lp-hybrid')
      })
    } else {
      const found = allSamples.value.find((item) => item.symbol === symbol)
      if (found) {
        const promoteHybrid =
          strategySlice.chartStrategyId.value === 'off' ||
          isIntradayChartStrategyId(strategySlice.chartStrategyId.value)
        Promise.resolve(marketSlice.selectSample(found)).then(() => {
          if (marketSlice.source.value?.symbol !== found.symbol) return
          onAfterSuccess?.(found.id)
          if (promoteHybrid) strategySlice.setChartStrategy('lp-carry-hybrid')
        })
      }
    }
    closePortfolioRotation()
  }

  return {
    allSamples,
    rotationOpen,
    rotationVisited,
    rotationRunning,
    rotationError,
    rotationPresets: ROTATION_PRESETS,
    rotationPresetId,
    rotationMaxSlots,
    rotationUseMakerLadder,
    rotationResult,
    openPortfolioRotation,
    closePortfolioRotation,
    setRotationPreset,
    setRotationMaxSlots,
    toggleRotationMakerLadder,
    runPortfolioRotation,
    jumpToRotationSymbol,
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
