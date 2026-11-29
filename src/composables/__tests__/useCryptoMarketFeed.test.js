import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useDataLoader } from '../useDataLoader.js'
import { CRYPTO_PRESET_PAIRS, useCryptoMarketFeed } from '../useCryptoMarketFeed.js'

const INTRADAY_DIR = resolve(process.cwd(), 'public/data/crypto-intraday')

function makeBinanceRow(ts, close = 50000, step = 900_000) {
  return [
    ts,
    String(close * 0.999),
    String(close * 1.001),
    String(close * 0.998),
    String(close),
    '25',
    ts + step - 1,
    String(close * 25),
  ]
}

async function diskFallbackFetch(url) {
  const prefix = '/data/crypto-intraday/'
  if (url.startsWith(prefix)) {
    const file = url.slice(prefix.length)
    const text = await readFile(join(INTRADAY_DIR, file), 'utf8')
    return { ok: true, status: 200, json: async () => JSON.parse(text) }
  }
  return { ok: false, status: 503, json: async () => ({}) }
}

describe('useCryptoMarketFeed and static intraday datasets', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('validates all 30 static intraday fallback JSON datasets and manifest.json', async () => {
    const manifest = JSON.parse(await readFile(join(INTRADAY_DIR, 'manifest.json'), 'utf8'))
    expect(manifest.presets).toHaveLength(12)
    expect(Object.keys(manifest.entries)).toHaveLength(30)

    for (const [key, meta] of Object.entries(manifest.entries)) {
      const payload = JSON.parse(await readFile(join(INTRADAY_DIR, meta.file), 'utf8'))
      expect(payload.symbol).toBe(meta.symbol)
      expect(payload.interval).toBe(meta.interval)
      expect(payload.bars).toHaveLength(300)
      expect(payload.perp.fundingHistory).toHaveLength(24)
      expect(payload.bars[0].date).toBe(meta.firstDate)
      expect(payload.bars.at(-1).date).toBe(meta.lastDate)
      for (let i = 0; i < payload.bars.length; i += 1) {
        const b = payload.bars[i]
        expect(b.high).toBeGreaterThanOrEqual(Math.max(b.open, b.close))
        expect(b.low).toBeLessThanOrEqual(Math.min(b.open, b.close))
        expect(b.volume).toBeGreaterThan(0)
        if (i > 0) expect(b.timestamp).toBeGreaterThan(payload.bars[i - 1].timestamp)
      }
      expect(key).toBe(`${meta.symbol}:${meta.interval}`)
    }
  })

  it('loads live Spot + Perp data with provenance and isolates source id by symbol and interval', async () => {
    const t0 = Date.UTC(2026, 9, 23, 0, 0)
    const fetchMock = vi.fn(async (url) => {
      if (url.includes('data-api.binance.vision')) {
        return {
          ok: true,
          status: 200,
          json: async () => [makeBinanceRow(t0, 62000), makeBinanceRow(t0 + 900_000, 62100)],
        }
      }
      if (url.includes('premiumIndex')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            markPrice: '62120',
            indexPrice: '62100',
            lastFundingRate: '0.0001',
            nextFundingTime: t0 + 28_800_000,
          }),
        }
      }
      if (url.includes('fundingRate')) return { ok: true, status: 200, json: async () => [] }
      if (url.includes('fapi/v1/klines'))
        return { ok: true, status: 200, json: async () => [makeBinanceRow(t0 + 900_000, 62120)] }
      return { ok: false, status: 404, json: async () => ({}) }
    })

    const data = useDataLoader({})
    const scope = effectScope()
    const feed = scope.run(() => useCryptoMarketFeed({ data, fetchImpl: fetchMock, baseUrl: '/', now: () => t0 }))

    expect(CRYPTO_PRESET_PAIRS).toHaveLength(12)
    await feed.loadCryptoMarket({ symbol: 'BTCUSDT', interval: '15m' })

    expect(feed.state.value).toMatchObject({
      status: 'ready',
      mode: 'live',
      symbol: 'BTCUSDT',
      interval: '15m',
      spotSource: 'binance-spot-vision',
      perpSource: 'binance-fapi',
      fundingRate: 0.0001,
    })
    expect(data.source.value.id).toBe('crypto-BTCUSDT-15m')
    expect(data.rows.value).toHaveLength(2)
    expect(data.loading.value).toBe(false)
    scope.stop()
  })

  it('falls back seamlessly to public/data/crypto-intraday/ on network failure and to bundled CSV on 1d', async () => {
    const data = useDataLoader({})
    const scope = effectScope()
    const feed = scope.run(() =>
      useCryptoMarketFeed({ data, fetchImpl: diskFallbackFetch, baseUrl: '/', now: () => Date.UTC(2026, 10, 25) }),
    )

    await feed.loadCryptoMarket({ symbol: 'ETHUSDT', interval: '1h' })
    expect(feed.state.value).toMatchObject({
      status: 'ready',
      mode: 'fallback',
      symbol: 'ETHUSDT',
      interval: '1h',
      spotSource: 'static-intraday-json',
      perpSource: 'static-fallback',
    })
    expect(data.rows.value).toHaveLength(300)
    expect(data.rows.value[0].date).toMatch(/T.*Z$/)

    await feed.setIntradayInterval('1d')
    expect(feed.state.value).toMatchObject({
      status: 'ready',
      mode: 'fallback',
      symbol: 'ETHUSDT',
      interval: '1d',
      spotSource: 'bundled-csv',
      perpSource: 'unavailable',
    })
    expect(data.rows.value.length).toBeGreaterThan(2000)
    expect(data.rows.value[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    scope.stop()
  })

  it('supports custom USDT pairs, cancels stale requests on rapid switches, and cleans up auto-poll timers', async () => {
    vi.useFakeTimers()
    const t0 = Date.UTC(2026, 9, 23, 0, 0)
    let resolveSlow
    const fetchMock = vi.fn((url, { signal }) => {
      if (url.includes('symbol=PEPEUSDT')) {
        return new Promise((resolve, reject) => {
          resolveSlow = () => resolve({ ok: true, status: 200, json: async () => [makeBinanceRow(t0, 0.000012)] })
          signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        })
      }
      if (url.includes('symbol=DOGEUSDT') && url.includes('data-api.binance.vision')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [makeBinanceRow(t0, 0.25), makeBinanceRow(t0 + 900_000, 0.26)],
        })
      }
      return Promise.resolve({ ok: false, status: 503, json: async () => ({}) })
    })

    const data = useDataLoader({})
    const scope = effectScope()
    const feed = scope.run(() => useCryptoMarketFeed({ data, fetchImpl: fetchMock, baseUrl: '/', now: () => t0 }))

    const slowReq = feed.loadCustomCryptoPair('pepe/usdt', '15m')
    const fastReq = feed.loadCustomCryptoPair('DOGEUSDT', '15m')
    await fastReq
    resolveSlow?.()
    await slowReq

    expect(data.source.value.symbol).toBe('DOGEUSDT')
    expect(feed.state.value.symbol).toBe('DOGEUSDT')

    feed.setAutoPoll(true, 5000)
    const callsBeforePoll = fetchMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(5100)
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforePoll)

    scope.stop()
    const callsAfterDispose = fetchMock.mock.calls.length
    await vi.advanceTimersByTimeAsync(15000)
    expect(fetchMock.mock.calls.length).toBe(callsAfterDispose)
  })

  it('clears loading when a poll supersedes a non-poll load and handles setIntradayInterval while loading', async () => {
    const t0 = Date.UTC(2026, 9, 23, 0, 0)
    let releaseFirst
    const fetchMock = vi.fn((url, { signal }) => {
      if (url.includes('interval=5m')) {
        return new Promise((resolve, reject) => {
          releaseFirst = () =>
            resolve({
              ok: true,
              status: 200,
              json: async () => [makeBinanceRow(t0, 62000), makeBinanceRow(t0 + 300_000, 62100)],
            })
          signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        })
      }
      if (url.includes('data-api.binance.vision')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [makeBinanceRow(t0, 62000), makeBinanceRow(t0 + 900_000, 62200)],
        })
      }
      return Promise.resolve({ ok: false, status: 503, json: async () => ({}) })
    })

    const data = useDataLoader({})
    const scope = effectScope()
    const feed = scope.run(() => useCryptoMarketFeed({ data, fetchImpl: fetchMock, baseUrl: '/', now: () => t0 }))

    const first = feed.loadCryptoMarket({ symbol: 'BTCUSDT', interval: '5m' })
    expect(data.loading.value).toBe(true)
    // While initial load is still in-flight (data.source is null), setIntradayInterval picks up state.symbol
    const switched = feed.setIntradayInterval('15m')
    await switched
    releaseFirst?.()
    await first

    expect(data.loading.value).toBe(false)
    expect(data.source.value.interval).toBe('15m')

    // Verify importText infers intraday interval from ISO timestamps
    const csv1h = [
      'date,open,high,low,close,volume',
      `${new Date(t0).toISOString()},100,101,99,100,10`,
      `${new Date(t0 + 3_600_000).toISOString()},100,102,99,101,12`,
    ].join('\n')
    data.importText(csv1h, 'imported-1h')
    expect(data.source.value.interval).toBe('1h')
    scope.stop()
  })

  it('clears data.loading and loadingSampleId when importText or dispose aborts an in-flight loadCryptoMarket (T2.3)', async () => {
    const t0 = Date.UTC(2026, 9, 23, 0, 0)
    let resolvePending
    const fetchMock = vi.fn((url, { signal }) => {
      return new Promise((resolve, reject) => {
        resolvePending = () =>
          resolve({
            ok: true,
            status: 200,
            json: async () => [makeBinanceRow(t0, 62000), makeBinanceRow(t0 + 900_000, 62100)],
          })
        signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
      })
    })

    const data = useDataLoader(
      {},
      () => {},
      (src) => feed.syncStaticSource(src),
    )
    const scope = effectScope()
    const feed = scope.run(() => useCryptoMarketFeed({ data, fetchImpl: fetchMock, baseUrl: '/', now: () => t0 }))

    const pending = feed.loadCryptoMarket({ symbol: 'BTCUSDT', interval: '15m' })
    expect(data.loading.value).toBe(true)
    expect(data.loadingSampleId.value).toBe('crypto-BTCUSDT-15m')

    const csv = [
      'date,open,high,low,close,volume',
      '2026-10-01,100,101,99,100,10',
      '2026-10-02,100,102,99,101,12',
    ].join('\n')
    data.importText(csv, '我的CSV')

    expect(data.loading.value).toBe(false)
    expect(data.loadingSampleId.value).toBe('')
    expect(data.source.value.label).toBe('我的CSV')

    resolvePending?.()
    await pending
    expect(data.loading.value).toBe(false)
    expect(data.loadingSampleId.value).toBe('')
    expect(data.source.value.label).toBe('我的CSV')

    const pending2 = feed.loadCryptoMarket({ symbol: 'ETHUSDT', interval: '15m' })
    expect(data.loading.value).toBe(true)
    scope.stop()
    expect(data.loading.value).toBe(false)
    expect(data.loadingSampleId.value).toBe('')
    await pending2
  })
})
