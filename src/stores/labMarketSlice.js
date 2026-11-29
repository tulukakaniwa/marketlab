import { computed } from 'vue'
import { analyzeIntradayMicrostructure } from '../domain/market-data/intradayMicrostructure.js'
import { marketSamples } from '../domain/market-data/ohlcv.js'
import { inferTdpy, normalizeInterval, resolveBarsPerYear } from '../domain/market-data/tdpy.js'
import { useDataLoader } from '../composables/useDataLoader.js'
import { useCryptoMarketFeed } from '../composables/useCryptoMarketFeed.js'
import { useMarketState } from '../composables/useMarketState.js'
import { useLabCursor } from '../composables/useLabCursor.js'
import { useHoverPreview } from '../composables/useHoverPreview.js'
import { resolveCryptoPerpSnapshot } from '../composables/useIntradayLabState.js'

export function createLabMarketSlice(planning) {
  const { input } = planning
  let cryptoFeed = null
  const data = useDataLoader(
    input,
    () => {},
    (appliedSource) => cryptoFeed?.syncStaticSource(appliedSource),
  )
  const { rows, cursor } = data
  const sourceKey = computed(() => data.source.value?.id ?? data.source.value?.symbol ?? data.source.value?.label ?? '')
  const sourceLabel = computed(() => data.source.value?.label ?? '未载入')

  const inferredTdpyMeta = computed(() => inferTdpy(data.source.value))
  const tdpyOverrideKey = computed(
    () => data.source.value?.symbol ?? data.source.value?.id ?? data.source.value?.label ?? '',
  )
  const tdpyMeta = computed(() => {
    const key = tdpyOverrideKey.value
    const override = key ? planning.tdpyOverride[key] : null
    if (Number.isFinite(override) && override > 0) {
      return {
        value: override,
        basis: 'explicit-override',
        label: `手动覆盖 ${override}`,
        inferredBasis: inferredTdpyMeta.value.basis,
      }
    }
    return inferredTdpyMeta.value
  })
  const effectiveTdpy = computed(() => tdpyMeta.value.value)
  const activeInterval = computed(() => {
    const explicit = data.source.value?.interval ?? data.source.value?.timeframe
    const raw = explicit ?? (tdpyMeta.value.basis === 'crypto' ? (cryptoFeed?.interval.value ?? '1d') : '1d')
    return normalizeInterval(raw) ?? '1d'
  })
  const isIntraday = computed(() => activeInterval.value !== '1d')
  const marketKind = computed(() =>
    tdpyMeta.value.basis === 'crypto' ? 'crypto' : (data.source.value?.market ?? 'equity'),
  )
  const barsPerYearMeta = computed(() =>
    resolveBarsPerYear({
      sample: data.source.value,
      interval: activeInterval.value,
      tradingDaysPerYear: effectiveTdpy.value,
    }),
  )
  const effectiveBarsPerYear = computed(() => barsPerYearMeta.value.barsPerYear)

  const cryptoPerpFields = computed(() =>
    resolveCryptoPerpSnapshot({
      source: data.source.value,
      tdpyMeta: tdpyMeta.value,
      feed: cryptoFeed.state.value,
      input,
    }),
  )

  const baseInput = computed(() => ({
    ...input,
    perpTwap: cryptoPerpFields.value.perpTwap ?? 0,
    spotTwap: cryptoPerpFields.value.spotTwap ?? 0,
    fundingRate: cryptoPerpFields.value.fundingRate,
    perpMarkPrice: cryptoPerpFields.value.perpMarkPrice,
    indexPrice: cryptoPerpFields.value.indexPrice,
    basisBps: cryptoPerpFields.value.basisBps,
    tradingDaysPerYear: effectiveBarsPerYear.value,
    barsPerYear: effectiveBarsPerYear.value,
    interval: activeInterval.value,
    strategyProfile: input.strategyProfile,
  }))

  const marketState = useMarketState(rows, cursor, baseInput)
  const activeMarketStates = computed(() => marketState.marketStateActive.value)

  const labCursor = useLabCursor({
    rows,
    cursor,
    sourceKey,
    input,
    activeRows: marketState.activeRows,
    effectiveBarsPerYear,
  })

  cryptoFeed = useCryptoMarketFeed({
    data,
    getWasAtTail: () => rows.value.length > 0 && cursor.value >= rows.value.length - 1,
    onTailPollApplied: (latestDate, nextSource) => {
      const key = nextSource?.id ?? nextSource?.symbol ?? nextSource?.label ?? ''
      if (key && latestDate) labCursor.observationDates[key] = latestDate
    },
  })

  const intradayMicrostructure = computed(() => {
    if (!marketState.activeRows.value.length) return []
    return analyzeIntradayMicrostructure(marketState.activeRows.value, {
      interval: activeInterval.value,
      barsPerYear: effectiveBarsPerYear.value,
      sample: data.source.value,
      marketStates: activeMarketStates.value,
    }).path
  })

  const hover = useHoverPreview({
    rows,
    activeRows: marketState.activeRows,
    market: marketState.market,
    marketStateActive: marketState.marketStateActive,
    formulaPath: marketState.formulaPath,
    observationDate: labCursor.observationDate,
  })

  function selectSample(sample) {
    return data.loadSample(sample)
  }

  function retryLast() {
    const sample = data.error.value?.sample
    if (sample?.id?.startsWith('crypto-') && sample?.symbol) {
      return cryptoFeed.loadCryptoMarket({ symbol: sample.symbol, interval: sample.interval })
    }
    return data.retryLast()
  }

  function setCursor(next) {
    labCursor.setCursorIndex(next)
  }

  function setInterval(nextInterval) {
    const normalized = normalizeInterval(nextInterval) ?? '1d'
    if (tdpyMeta.value.basis === 'crypto' || data.source.value?.market === '加密') {
      return cryptoFeed.setIntradayInterval(normalized)
    }
    return null
  }

  function loadSymbol(symbol, interval = activeInterval.value) {
    const upper = String(symbol ?? '')
      .trim()
      .toUpperCase()
    if (!upper) return null
    if (upper.endsWith('USDT') || tdpyMeta.value.basis === 'crypto') {
      return cryptoFeed.loadCustomCryptoPair(upper, interval)
    }
    const found = marketSamples.find((s) => s.symbol === upper || s.symbol === symbol)
    return found ? data.loadSample(found) : null
  }

  return {
    data,
    cryptoFeed,
    sourceKey,
    sourceLabel,
    rows: data.rows,
    source: data.source,
    loading: data.loading,
    loadingSampleId: data.loadingSampleId,
    error: data.error,
    cursor: data.cursor,
    marketKind,
    marketSamples,
    tdpyMeta,
    effectiveTdpy,
    tdpyOverrideKey,
    activeInterval,
    isIntraday,
    barsPerYearMeta,
    effectiveBarsPerYear,
    cryptoPerpFields,
    baseInput,
    activeRows: marketState.activeRows,
    marketState: marketState.marketStateFull,
    marketStateActive: activeMarketStates,
    market: marketState.market,
    costPath: marketState.costPath,
    formulaPath: marketState.formulaPath,
    intradayMicrostructure,
    microstructure: intradayMicrostructure,
    loadBtcHistory: data.loadBtcHistory,
    loadSample: data.loadSample,
    selectSample,
    retryLast,
    dismissError: data.dismissError,
    importText: data.importText,
    loadCryptoMarket: cryptoFeed.loadCryptoMarket,
    setIntradayInterval: cryptoFeed.setIntradayInterval,
    loadCustomCryptoPair: cryptoFeed.loadCustomCryptoPair,
    refreshCryptoFeed: cryptoFeed.refreshCryptoFeed,
    setCryptoAutoPoll: cryptoFeed.setAutoPoll,
    cryptoFeedState: cryptoFeed.state,
    cryptoPresets: cryptoFeed.presets,
    cryptoAutoPoll: cryptoFeed.autoPoll,
    cryptoPollMs: cryptoFeed.pollMs,
    loadSymbol,
    setInterval,
    setCursor,
    ...labCursor,
    ...hover,
  }
}
