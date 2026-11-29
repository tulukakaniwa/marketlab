import { describe, expect, it } from 'vitest'
import {
  INTRADAY_INTERVALS,
  MARKET_SESSION_MINUTES,
  inferTdpy,
  normalizeInterval,
  resolveBarsPerDay,
  resolveBarsPerYear,
} from '../market-data/tdpy.js'

describe('inferTdpy', () => {
  it('detects crypto by market or symbol token', () => {
    expect(inferTdpy({ symbol: 'BTCUSDT', market: '加密' })).toEqual({
      value: 365,
      basis: 'crypto',
      label: '加密 365',
    })
    expect(inferTdpy({ symbol: 'ETHUSDT' }).basis).toBe('crypto')
  })

  it('detects US equities', () => {
    expect(inferTdpy({ symbol: 'AAPL', market: '美股' })).toEqual({
      value: 252,
      basis: 'us',
      label: '美股 252',
    })
  })

  it('detects Hong Kong equities before alphabetic fallback', () => {
    expect(inferTdpy({ symbol: '0700.HK', market: '港股' }).value).toBe(242)
    expect(inferTdpy({ symbol: '9988.HK' }).basis).toBe('hk')
  })

  it('detects China A shares', () => {
    expect(inferTdpy({ symbol: '600519', market: 'A股' }).value).toBe(242)
    expect(inferTdpy({ symbol: '300750' }).basis).toBe('cn')
  })

  it('keeps unknown input missing instead of guessing a 365-session market', () => {
    const missing = { value: null, basis: 'missing-input', label: '待识别' }
    expect(inferTdpy(null)).toEqual(missing)
    expect(inferTdpy({})).toEqual(missing)
    expect(inferTdpy({ symbol: '???' })).toEqual(missing)
  })
})

describe('barsPerYear time-scale unification', () => {
  it('exposes canonical intervals and actual session minutes per market', () => {
    expect(INTRADAY_INTERVALS.map((item) => item.id)).toEqual(['1m', '5m', '15m', '1h', '4h', '1d'])
    expect(MARKET_SESSION_MINUTES).toEqual({ crypto: 1440, us: 390, hk: 330, cn: 240 })
    expect(normalizeInterval('1日')).toBe('1d')
    expect(normalizeInterval('60')).toBe('1h')
    expect(normalizeInterval('240')).toBe('4h')
    expect(normalizeInterval('bad-tf')).toBeNull()
  })

  it('computes exact barsPerYear across 1m/5m/15m/1h/4h/1d for Crypto, US, HK, and CN', () => {
    const expected = {
      crypto: {
        sample: { symbol: 'BTCUSDT', market: '加密' },
        tdpy: 365,
        byInterval: { '1m': 525600, '5m': 105120, '15m': 35040, '1h': 8760, '4h': 2190, '1d': 365 },
      },
      us: {
        sample: { symbol: 'NVDA', market: '美股' },
        tdpy: 252,
        byInterval: { '1m': 98280, '5m': 19656, '15m': 6552, '1h': 1638, '4h': 409.5, '1d': 252 },
      },
      hk: {
        sample: { symbol: '0700.HK', market: '港股' },
        tdpy: 242,
        byInterval: { '1m': 79860, '5m': 15972, '15m': 5324, '1h': 1331, '4h': 332.75, '1d': 242 },
      },
      cn: {
        sample: { symbol: '600519', market: 'A股' },
        tdpy: 242,
        byInterval: { '1m': 58080, '5m': 11616, '15m': 3872, '1h': 968, '4h': 242, '1d': 242 },
      },
    }

    for (const [basis, spec] of Object.entries(expected)) {
      for (const [interval, barsPerYear] of Object.entries(spec.byInterval)) {
        const res = resolveBarsPerYear({ sample: spec.sample, interval })
        expect(res.barsPerYear).toBe(barsPerYear)
        expect(res.tradingDaysPerYear).toBe(spec.tdpy)
        expect(res.basis).toBe(basis)
        expect(res.interval).toBe(interval)
      }
    }
  })

  it('preserves daily backward compatibility, explicit overrides, and missing/invalid handling', () => {
    expect(resolveBarsPerYear({ sample: { symbol: 'BTCUSDT', interval: '1日' } }).barsPerYear).toBe(365)
    expect(
      resolveBarsPerYear({ sample: { symbol: 'BTCUSDT' }, interval: '1h', tradingDaysPerYear: 360 }).barsPerYear,
    ).toBe(8640)
    expect(resolveBarsPerDay({ sample: { symbol: '???' }, interval: '15m' })).toMatchObject({
      barsPerDay: null,
      basis: 'missing-input',
    })
    expect(resolveBarsPerYear({ sample: { symbol: 'BTCUSDT' }, interval: 'bad' })).toMatchObject({
      barsPerYear: null,
      basis: 'invalid-interval',
    })
  })
})
