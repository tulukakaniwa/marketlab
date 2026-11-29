import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CRYPTO_INTERVALS,
  FAPI_BASE,
  SPOT_API_BASE,
  fetchBinanceCryptoMarket,
  fetchBinancePerpMarket,
  fetchBinanceSpotKlines,
  isValidBinanceUsdtSymbol,
  normalizeBinanceUsdtSymbol,
  normalizeCryptoInterval,
} from '../binancePublicClient.js'

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

function makeKlineTuple(timestamp, close = 50000, intervalMs = 900_000) {
  return [
    timestamp,
    String(close - 50),
    String(close + 100),
    String(close - 100),
    String(close),
    '12.5',
    timestamp + intervalMs - 1,
    '625000',
  ]
}

describe('binancePublicClient', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('normalizes valid USDT symbols and rejects invalid symbols or intervals', () => {
    expect(normalizeBinanceUsdtSymbol(' btc/usdt ')).toBe('BTCUSDT')
    expect(normalizeBinanceUsdtSymbol('eth-usdt')).toBe('ETHUSDT')
    expect(isValidBinanceUsdtSymbol('SOL_USDT')).toBe(true)
    expect(isValidBinanceUsdtSymbol('AAPL')).toBe(false)
    expect(isValidBinanceUsdtSymbol('BTCUSDC')).toBe(false)
    expect(() => normalizeBinanceUsdtSymbol('A')).toThrow(/无效/)
    expect(normalizeCryptoInterval('1日')).toBe('1d')
    expect(CRYPTO_INTERVALS).toEqual(['5m', '15m', '1h', '4h', '1d'])
    expect(() => normalizeCryptoInterval('3d')).toThrow(/不支持/)
  })

  it.each(['5m', '15m', '1h', '4h', '1d'])(
    'fetches Spot klines for %s using data-api.binance.vision',
    async (interval) => {
      const t0 = Date.UTC(2026, 9, 23, 0, 0)
      const stepMs =
        interval === '1d'
          ? 86_400_000
          : interval === '4h'
            ? 14_400_000
            : interval === '1h'
              ? 3_600_000
              : interval === '15m'
                ? 900_000
                : 300_000
      const fetchMock = vi.fn(async () =>
        jsonResponse([makeKlineTuple(t0 + stepMs, 61000, stepMs), makeKlineTuple(t0, 60000, stepMs)]),
      )

      const result = await fetchBinanceSpotKlines({
        symbol: 'btc/usdt',
        interval,
        limit: 120,
        fetchImpl: fetchMock,
        now: () => t0 + stepMs * 2,
      })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls[0][0]).toBe(
        `${SPOT_API_BASE}/api/v3/klines?symbol=BTCUSDT&interval=${interval}&limit=120`,
      )
      expect(result.source).toBe('binance-spot-vision')
      expect(result.rows.map((r) => r.timestamp)).toEqual([t0, t0 + stepMs])
      expect(result.rows[0].date).toBe(interval === '1d' ? '2026-10-23' : '2026-10-23T00:00:00.000Z')
    },
  )

  it('enriches Spot with Perp premiumIndex, fundingRate, and perp klines via fapi.binance.com', async () => {
    const t0 = Date.UTC(2026, 9, 23, 12, 0)
    const fetchMock = vi.fn(async (url) => {
      if (url.startsWith(`${SPOT_API_BASE}/api/v3/klines`)) {
        return jsonResponse([makeKlineTuple(t0, 3000, 3_600_000)])
      }
      if (url.startsWith(`${FAPI_BASE}/fapi/v1/premiumIndex`)) {
        return jsonResponse({
          symbol: 'ETHUSDT',
          markPrice: '3003.00',
          indexPrice: '3000.00',
          lastFundingRate: '0.000125',
          nextFundingTime: t0 + 28_800_000,
        })
      }
      if (url.startsWith(`${FAPI_BASE}/fapi/v1/fundingRate`)) {
        return jsonResponse([{ fundingTime: t0, fundingRate: '0.000100', markPrice: '3001.00' }])
      }
      if (url.startsWith(`${FAPI_BASE}/fapi/v1/klines`)) {
        return jsonResponse([makeKlineTuple(t0, 3003, 3_600_000)])
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const market = await fetchBinanceCryptoMarket({
      symbol: 'ETHUSDT',
      interval: '1h',
      fetchImpl: fetchMock,
      now: () => t0 + 1000,
    })

    expect(market.spotSource).toBe('binance-spot-vision')
    expect(market.spotTwap).toBe(3000)
    expect(market.perp.available).toBe(true)
    expect(market.perp.perpSource).toBe('binance-fapi')
    expect(market.perp.basisBps).toBeCloseTo(10, 6)
    expect(market.perp.fundingRate).toBeCloseTo(0.000125, 8)
    expect(market.perp.perpTwap).toBe(3003)
    expect(market.perp.fundingHistory).toHaveLength(1)
  })

  it('degrades non-blockingly when Perp endpoints fail while Spot succeeds', async () => {
    const t0 = Date.UTC(2026, 9, 23, 12, 0)
    const fetchMock = vi.fn(async (url) => {
      if (url.startsWith(SPOT_API_BASE)) {
        return jsonResponse([makeKlineTuple(t0, 150, 900_000)])
      }
      throw new Error('fapi blocked')
    })

    const market = await fetchBinanceCryptoMarket({
      symbol: 'SOLUSDT',
      interval: '15m',
      fetchImpl: fetchMock,
      now: () => t0,
    })

    expect(market.rows).toHaveLength(1)
    expect(market.perp.available).toBe(false)
    expect(market.perp.perpSource).toBe('unavailable')
    expect(market.perp.fundingRate).toBeNull()
    expect(market.perp.errors).toHaveLength(3)
  })

  it('aborts on timeout when fetch hangs past timeoutMs', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(
      (_url, { signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')))
        }),
    )

    const promise = fetchBinancePerpMarket({
      symbol: 'BTCUSDT',
      interval: '15m',
      timeoutMs: 250,
      fetchImpl: fetchMock,
    })
    await vi.advanceTimersByTimeAsync(300)
    const perp = await promise
    expect(perp.available).toBe(false)
    expect(perp.errors[0]).toMatch(/超时/)
  })
})
