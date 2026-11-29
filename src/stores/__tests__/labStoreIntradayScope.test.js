import { setActivePinia, createPinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useLabStore } from '../labStore.js'

describe('useLabStore intraday scope reconciliation & crypto tdpy override', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear()
    }
  })

  it('reconciles chartStrategyId synchronously when loading clears after a failed crypto fetch and preserves perp on crypto tdpy override', async () => {
    const lab = useLabStore()
    const moutai = lab.marketSamples.find((s) => s.symbol === '600519')
    await lab.selectSample(moutai)
    lab.setChartStrategy('off')
    expect(lab.chartStrategyId).toBe('off')

    let rejectFirst
    const origFetch = globalThis.fetch
    const deferredThenFail = () => {
      let first = true
      return () => {
        if (first) {
          first = false
          return new Promise((_, reject) => {
            rejectFirst = reject
          })
        }
        return Promise.resolve({ ok: false, status: 404, json: async () => ({}) })
      }
    }
    globalThis.fetch = deferredThenFail()
    try {
      const pending = lab.loadCustomCryptoPair('FOOBARUSDT', '15m')
      expect(lab.loading).toBe(true)
      lab.setChartStrategy('intraday-pin-sniper')
      // Even during loading, exposed chartStrategyId matches effectiveChartStrategyId
      expect(lab.chartStrategyId).toBe(lab.chartStrategy.strategyId)

      rejectFirst(new Error('network down'))
      await pending
      expect(lab.loading).toBe(false)
      expect(lab.source.symbol).toBe('600519')
      expect(lab.activeInterval).toBe('1d')
      expect(lab.chartStrategyId).toBe('off')
      expect(lab.chartStrategy.strategyId).toBe('off')

      // Repeat with intraday-lp-hybrid set mid-flight before failure -> scopes cleanly to lp-carry-hybrid
      globalThis.fetch = deferredThenFail()
      const pending2 = lab.loadCustomCryptoPair('FOOBARUSDT', '15m')
      lab.setChartStrategy('intraday-lp-hybrid')
      rejectFirst(new Error('network down'))
      await pending2
      expect(lab.chartStrategyId).toBe('lp-carry-hybrid')
      expect(lab.chartStrategy.strategyId).toBe('lp-carry-hybrid')
    } finally {
      globalThis.fetch = origFetch
    }

    // Manual tdpy override on crypto preserves inferredBasis === 'crypto' for perp snapshot
    const t0 = Date.UTC(2026, 9, 23, 0, 0)
    const fetchOk = async (url) => {
      if (url.includes('data-api.binance.vision')) {
        return {
          ok: true,
          status: 200,
          json: async () =>
            Array.from({ length: 24 }, (_, i) => {
              const ts = t0 + i * 900_000
              const p = 65000 + i * 10
              return [ts, String(p), String(p + 20), String(p - 20), String(p), '100', ts + 899_999, '12']
            }),
        }
      }
      if (url.includes('premiumIndex')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            markPrice: '65250',
            indexPrice: '65230',
            lastFundingRate: '0.00012',
            nextFundingTime: t0 + 28_800_000,
          }),
        }
      }
      if (url.includes('fundingRate')) return { ok: true, status: 200, json: async () => [] }
      if (url.includes('fapi/v1/klines')) {
        return { ok: true, status: 200, json: async () => [[t0, '65000', '65250', '64980', '65240', '50']] }
      }
      return { ok: false, status: 404, json: async () => ({}) }
    }
    globalThis.fetch = fetchOk
    try {
      await lab.loadCryptoMarket({ symbol: 'BTCUSDT', interval: '15m' })
    } finally {
      globalThis.fetch = origFetch
    }
    lab.setTdpyOverride('BTCUSDT', 360)
    expect(lab.tdpyMeta.basis).toBe('explicit-override')
    expect(lab.tdpyMeta.inferredBasis).toBe('crypto')
    expect(lab.effectiveInput.perpTwap).toBeGreaterThan(0)
    expect(lab.effectiveInput.fundingRate).toBe(0.00012)
  })
})
