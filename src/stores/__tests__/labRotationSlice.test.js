import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLabStore } from '../labStore.js'

function makeIntradayJson(count = 60, intervalMinutes = 60) {
  const startMs = Date.parse('2026-03-01T00:00:00.000Z')
  let prev = 100
  const bars = Array.from({ length: count }, (_, i) => {
    const ts = startMs + i * intervalMinutes * 60_000
    const close = Number((100 * (1 + 0.015 * Math.sin(i * 0.5))).toFixed(4))
    const open = prev
    prev = close
    return {
      date: new Date(ts).toISOString(),
      timestamp: ts,
      open,
      high: Number((Math.max(open, close) * 1.003).toFixed(4)),
      low: Number((Math.min(open, close) * 0.997).toFixed(4)),
      close,
      volume: 200,
    }
  })
  return JSON.stringify({ schemaVersion: 1, bars })
}

beforeEach(() => {
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useLabStore rotation slice (intraday preset & cancellation)', () => {
  it('loads static intraday JSON for crypto-intraday-1h and isolates cache per Pinia store', async () => {
    const jsonPayload = makeIntradayJson(60, 60)
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => jsonPayload,
    })
    vi.stubGlobal('fetch', fetchMock)

    const storeA = useLabStore(createPinia())
    await storeA.setRotationPreset('crypto-intraday-1h')
    expect(storeA.rotationError).toBe('')
    expect(storeA.rotationResult?.status).toBe('ready')
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/data/crypto-intraday/BTCUSDT-1h.json'))).toBe(true)

    const callsBeforeB = fetchMock.mock.calls.length
    const storeB = useLabStore(createPinia())
    await storeB.setRotationPreset('crypto-intraday-1h')
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforeB)
  })

  it('cancels stale in-flight run when setRotationPreset is called rapidly without awaiting', async () => {
    const json1h = makeIntradayJson(60, 60)
    const json15m = makeIntradayJson(60, 15)
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => ({
        ok: true,
        status: 200,
        text: async () => (String(url).includes('-15m.json') ? json15m : json1h),
      })),
    )

    const store = useLabStore(createPinia())
    const firstRun = store.setRotationPreset('crypto-intraday-1h')
    const secondRun = store.setRotationPreset('crypto-intraday-15m')
    await Promise.all([firstRun, secondRun])

    expect(store.rotationPresetId).toBe('crypto-intraday-15m')
    expect(store.rotationRunning).toBe(false)
    expect(store.rotationResult?.status).toBe('ready')
  })

  it('falls back to Binance public spot klines when static intraday JSON is missing (404)', async () => {
    const startMs = Date.parse('2026-03-01T00:00:00.000Z')
    const klines = Array.from({ length: 60 }, (_, i) => {
      const ts = startMs + i * 3600_000
      const p = (100 + Math.sin(i * 0.4) * 2).toFixed(4)
      return [ts, p, p, p, p, '150', ts + 3599_999, '15000', 10, '75', '7500', '0']
    })
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('data-api.binance.vision')) {
        return { ok: true, status: 200, json: async () => klines }
      }
      return { ok: false, status: 404, text: async () => '' }
    })
    vi.stubGlobal('fetch', fetchMock)

    const store = useLabStore(createPinia())
    await store.setRotationPreset('crypto-intraday-1h')
    expect(store.rotationResult?.status).toBe('ready')
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('data-api.binance.vision'))).toBe(true)
  })
})
