import { computed, onMounted } from 'vue'
import { inferTdpy } from '../domain/market-data/tdpy.js'
import stockIndex from '../data/stock-index.json'

const QUICK_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'NVDA', '600519', '0700.HK']

export function useWorkbenchBoot({ lab, lastSampleId }) {
  const allSamples = computed(() => {
    const curated = new Map(lab.marketSamples.map((s) => [s.symbol, s]))
    for (const s of stockIndex) {
      if (!curated.has(s.symbol)) curated.set(s.symbol, s)
    }
    return [...curated.values()]
  })

  const quickSamples = computed(() =>
    QUICK_SYMBOLS.map((sym) => allSamples.value.find((s) => s.symbol === sym)).filter(Boolean),
  )

  onMounted(() => {
    if (!lab.rows.length && allSamples.value.length) {
      const saved = lastSampleId.value ? allSamples.value.find((item) => item.id === lastSampleId.value) : null
      if (saved && inferTdpy(saved).basis !== 'crypto') {
        lab.loadSample(saved)
        return
      }
      if (typeof lab.loadCryptoMarket === 'function') {
        const cryptoSymbol = saved?.symbol && inferTdpy(saved).basis === 'crypto' ? saved.symbol : 'BTCUSDT'
        const bootInterval = lab.activeInterval === '1d' ? '15m' : lab.activeInterval
        lastSampleId.value = `crypto-${cryptoSymbol}-${bootInterval}`
        lab.loadCryptoMarket({ symbol: cryptoSymbol, interval: bootInterval })
        return
      }
      const fallback = saved ?? allSamples.value.find((item) => item.symbol === 'BTCUSDT') ?? allSamples.value[0]
      if (fallback) {
        lastSampleId.value = fallback.id
        lab.loadSample(fallback)
      }
    }
  })

  return { allSamples, quickSamples }
}
