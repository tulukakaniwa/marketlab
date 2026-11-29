import { describe, expect, it } from 'vitest'
import { assessOhlcvQuality, normalizeBinanceKlines, parseCsvText } from '../market-data/ohlcv.js'

function candle(index, { flatBody = false, ranged = true } = {}) {
  const open = 100 + index
  const close = flatBody ? open : open + (index % 2 ? -1 : 1)
  return {
    date: `2026-01-${String((index % 28) + 1).padStart(2, '0')}`,
    timestamp: Date.UTC(2026, 0, index + 1),
    open,
    high: ranged ? Math.max(open, close) + 2 : open,
    low: ranged ? Math.min(open, close) - 2 : open,
    close,
    volume: 1_000,
  }
}

describe('assessOhlcvQuality', () => {
  it('flags a ranged series whose opening prices were replaced by closes', () => {
    const result = assessOhlcvQuality(Array.from({ length: 30 }, (_, index) => candle(index, { flatBody: true })))

    expect(result.flatBodyRatio).toBe(1)
    expect(result.suspectedSyntheticOpen).toBe(true)
  })

  it('accepts normal red and green candle bodies', () => {
    const result = assessOhlcvQuality(Array.from({ length: 30 }, (_, index) => candle(index)))

    expect(result.flatBodyRatio).toBe(0)
    expect(result.suspectedSyntheticOpen).toBe(false)
  })

  it('does not mistake a short or zero-range series for synthetic opens', () => {
    const result = assessOhlcvQuality(
      Array.from({ length: 10 }, (_, index) => candle(index, { flatBody: true, ranged: false })),
    )

    expect(result.rangedRows).toBe(0)
    expect(result.suspectedSyntheticOpen).toBe(false)
  })

  it('detects a common split ratio left in an unadjusted series', () => {
    const rows = [candle(0), candle(1)]
    rows[0].close = 1_208.88
    rows[0].high = 1_210
    rows[1].open = 120.37
    rows[1].high = 122
    rows[1].low = 119
    rows[1].close = 121.79

    const result = assessOhlcvQuality(rows)

    expect(result.corporateActionBreaks).toHaveLength(1)
    expect(result.corporateActionBreaks[0].splitRatio).toBe(0.1)
  })

  it('rejects a CSV row with missing volume instead of coercing it to zero', () => {
    const rows = parseCsvText('Date,Open,High,Low,Close,Volume\n2026-01-02,10,12,9,11,')

    expect(rows).toEqual([])
  })

  it('preserves optional notional and distinguishes a missing declared amount from no amount column', () => {
    for (const name of ['amount', 'Amount', '成交额']) {
      const rows = parseCsvText(
        `Date,Open,High,Low,Close,Volume,${name}\n2026-01-02,10,12,9,11,100,1050\n2026-01-03,11,12,9,10,100,`,
      )
      expect(rows[0].amount).toBe(1050)
      expect(Number.isFinite(rows[1].amount)).toBe(false)
      expect(Object.hasOwn(rows[1], 'amount')).toBe(true)
    }
    const rows = parseCsvText('Date,Open,High,Low,Close,Volume\n2026-01-02,10,12,9,11,100')
    expect(Object.hasOwn(rows[0], 'amount')).toBe(false)
  })

  it('preserves full UTC ISO timestamps including 00:00:00.000Z for intraday series while keeping 1d daily YYYY-MM-DD', () => {
    const t0 = Date.UTC(2026, 9, 23, 0, 0, 0)
    const t1 = Date.UTC(2026, 9, 23, 1, 0, 0)
    const t2 = Date.UTC(2026, 9, 23, 2, 0, 0)
    const klinesCsv = [`${t0},100,102,99,101,50`, `${t1},101,103,100,102,60`, `${t2},102,104,101,103,70`].join('\n')

    const autoDetected = parseCsvText(klinesCsv)
    expect(autoDetected.map((r) => r.date)).toEqual([
      '2026-10-23T00:00:00.000Z',
      '2026-10-23T01:00:00.000Z',
      '2026-10-23T02:00:00.000Z',
    ])

    const explicit1h = parseCsvText(`${t0},100,102,99,101,50`, { interval: '1h' })
    expect(explicit1h[0].date).toBe('2026-10-23T00:00:00.000Z')

    const dailyCsv = [`${Date.UTC(2026, 9, 21)},100,102,99,101,50`, `${Date.UTC(2026, 9, 22)},101,103,100,102,60`].join(
      '\n',
    )
    expect(parseCsvText(dailyCsv).map((r) => r.date)).toEqual(['2026-10-21', '2026-10-22'])
    expect(parseCsvText(dailyCsv, { interval: '1d' }).map((r) => r.date)).toEqual(['2026-10-21', '2026-10-22'])
  })

  it('normalizes Binance kline tuples, microsecond epochs, space-separated UTC timestamps, and quality checks', () => {
    const t0 = Date.UTC(2026, 9, 23, 0, 0, 0)
    const rows = normalizeBinanceKlines(
      [
        [t0 * 1000, '100', '105', '99', '104', '12.5', (t0 + 900_000 - 1) * 1000, '1280.5'],
        [t0 + 900_000, '104', '106', '103', '105', '15.0', t0 + 1_800_000 - 1, '1560.0'],
      ],
      { interval: '15m' },
    )
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      date: '2026-10-23T00:00:00.000Z',
      timestamp: t0,
      closeTime: t0 + 900_000 - 1,
      amount: 1280.5,
    })

    const headered = parseCsvText(
      [
        'Date,Open,High,Low,Close,Volume',
        '2026-10-23 00:00:00,100,102,99,101,50',
        '2026-10-23 00:15:00,101,103,100,102,60',
        `${t0 * 1000 + 1_800_000_000},102,104,101,103,70`,
      ].join('\n'),
    )
    expect(headered.map((r) => r.date)).toEqual([
      '2026-10-23T00:00:00.000Z',
      '2026-10-23T00:15:00.000Z',
      '2026-10-23T00:30:00.000Z',
    ])
    expect(assessOhlcvQuality(headered).duplicateRows).toBe(0)
  })
})
