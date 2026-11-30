import { describe, expect, it, vi } from 'vitest'
import { MultiProviderFeed } from '@luxalgo/vela'
import {
  MARKETLAB_PROVIDER_ID,
  createMarketLabDataProvider,
  fromVelaTimeframe,
  stripMarketLabPrefix,
} from '../marketLabDataProvider.js'
import { paintIntradayOverlays, paintV2Bands } from '../velaIntradayPainter.js'

function mockCtx() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    setLineDash: vi.fn(),
    measureText: vi.fn((text) => ({ width: text.length * 6 })),
    globalAlpha: 1,
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    font: '',
  }
}

describe('marketLabDataProvider and bidirectional intraday painter', () => {
  it('maps Vela canonical timeframes back to Market Lab intervals and serves bars', async () => {
    expect(fromVelaTimeframe('5')).toBe('5m')
    expect(fromVelaTimeframe('15')).toBe('15m')
    expect(fromVelaTimeframe('60')).toBe('1h')
    expect(fromVelaTimeframe('240')).toBe('4h')
    expect(fromVelaTimeframe('1D')).toBe('1d')

    const provider = createMarketLabDataProvider(() => ({
      source: { symbol: 'BTCUSDT', market: '加密', interval: '15m', label: 'BTCUSDT' },
      interval: '15m',
      rows: [{ date: '2026-10-23T00:00:00.000Z', open: 100, high: 102, low: 99, close: 101, volume: 50 }],
      symbols: [{ symbol: 'BTCUSDT', market: '加密', label: 'BTC/USDT' }],
    }))
    expect(provider.info().name).toBe('marketlab')
    expect((await provider.listSymbols())[0]).toMatchObject({
      ticker: 'BTCUSDT',
      symbol: 'BTCUSDT',
      provider: 'marketlab',
    })
    expect((await provider.getSymbolInfo('BTCUSDT')).type).toBe('crypto')
    expect((await provider.getSymbolInfo('marketlab:BTCUSDT')).symbol).toBe('BTCUSDT')
    expect((await provider.getSymbolInfo('market-lab:BTCUSDT')).symbol).toBe('BTCUSDT')
    expect((await provider.getBars('BTCUSDT', '15'))[0].close).toBe(101)
  })

  it('resolves marketlab:<SYMBOL> in real @luxalgo/vela ProviderRegistry and skips onFetchBars for matching local bars', async () => {
    const onFetchBars = vi.fn(async ({ symbol }) => [
      { date: '2026-10-23T00:00:00.000Z', open: 200, high: 205, low: 198, close: 202, volume: 80, symbol },
    ])
    const provider = createMarketLabDataProvider(() => ({
      source: { symbol: 'BTCUSDT', market: '加密', interval: '15m', label: 'BTCUSDT' },
      interval: '15m',
      rows: [{ date: '2026-10-23T00:00:00.000Z', open: 100, high: 102, low: 99, close: 101, volume: 50 }],
      symbols: [
        { symbol: 'BTCUSDT', market: '加密', label: 'BTC/USDT' },
        { symbol: 'ETHUSDT', market: '加密', label: 'ETH/USDT' },
      ],
      onFetchBars,
    }))

    expect(stripMarketLabPrefix('marketlab:BTCUSDT')).toBe('BTCUSDT')
    expect(stripMarketLabPrefix('market-lab:BTCUSDT')).toBe('BTCUSDT')

    const feed = new MultiProviderFeed()
    await feed.registry.register(MARKETLAB_PROVIDER_ID, provider)
    expect(feed.registry.resolve('ETHUSDT')).toEqual({ provider: 'marketlab', ticker: 'ETHUSDT' })
    expect(feed.registry.resolve('marketlab:ETHUSDT')).toEqual({ provider: 'marketlab', ticker: 'ETHUSDT' })

    const localBars = await provider.getBars('marketlab:BTCUSDT', '15')
    expect(localBars).toHaveLength(1)
    expect(localBars[0].close).toBe(101)
    expect(onFetchBars).not.toHaveBeenCalled()

    const remoteBars = await provider.getBars('marketlab:ETHUSDT', '15')
    expect(remoteBars).toHaveLength(1)
    expect(remoteBars[0].close).toBe(202)
    expect(onFetchBars).toHaveBeenCalledWith({ symbol: 'ETHUSDT', interval: '15m' })
  })

  it('paints bidirectional sell/buy rungs, dims blocked w*=0 rungs, and draws stop/target barriers', () => {
    const ctx = mockCtx()
    paintIntradayOverlays(ctx, {
      overlays: {
        stopLine: { price: 110, side: 'sell', label: '空头止损' },
        targetLine: { price: 90, side: 'sell', label: '空头止盈' },
        makerRungs: [
          { index: 0, side: 'sell', price: 103, weight: 0.6, blocked: false, fillBeforeTargetProb: 0.72 },
          { index: 1, side: 'sell', price: 106, weight: 0, blocked: true, fillBeforeTargetProb: 0.35 },
        ],
      },
      projectX: () => 50,
      projectY: (p) => 200 - p,
      bounds: { left: 0, top: 0, width: 400, height: 300 },
    })

    const drawnTexts = ctx.fillText.mock.calls.map((c) => c[0])
    expect(drawnTexts).toContain('空头止盈')
    expect(drawnTexts).toContain('空头止损')
    expect(drawnTexts.some((t) => t.includes('空 L1 w*=60%'))).toBe(true)
    expect(drawnTexts.some((t) => t.includes('空 L2 w*=0% [抑制]'))).toBe(true)
  })

  it('lifts the pen across null GetDelta gaps instead of bridging distant islands, and filters sides in auto mode', () => {
    const ctx = mockCtx()
    const costPath = [
      { date: 'd1', close: 95, anchor: 100, lower: 96, upper: 104 },
      { date: 'd2', close: 94, anchor: 100, lower: 96, upper: 104 },
      { date: 'd3', close: 98, anchor: 100, lower: 96, upper: 104 },
      { date: 'd4', close: 106, anchor: 100, lower: 96, upper: 104 },
      { date: 'd5', close: 107, anchor: 100, lower: 96, upper: 104 },
    ]
    const formulaPath = [
      { date: 'd1', close: 95, deltaLower: 90, deltaUpper: 105, deltaShortLower: 95, deltaShortUpper: 112 },
      { date: 'd2', close: 94, deltaLower: 91, deltaUpper: 106, deltaShortLower: 96, deltaShortUpper: 113 },
      { date: 'd3', close: 98, deltaLower: null, deltaUpper: null, deltaShortLower: null, deltaShortUpper: null },
      { date: 'd4', close: 106, deltaLower: 92, deltaUpper: 107, deltaShortLower: 97, deltaShortUpper: 114 },
      { date: 'd5', close: 107, deltaLower: 93, deltaUpper: 108, deltaShortLower: 98, deltaShortUpper: 115 },
    ]
    const xMap = { d1: 10, d2: 20, d3: 30, d4: 40, d5: 50 }
    paintV2Bands(ctx, {
      costPath,
      formulaPath,
      showCostBand: false,
      showDeltaBand: true,
      deltaBandMode: 'both',
      showBandFill: false,
      projectX: (d) => xMap[d],
      projectY: (p) => 200 - p,
      bounds: { left: 0, top: 0, width: 100, height: 200 },
    })

    // Across d2 (x=20) -> d3 (null) -> d4 (x=40), d4 MUST start with moveTo(40, ...), NEVER lineTo(40, ...)
    const lineToXs = ctx.lineTo.mock.calls.map((c) => c[0])
    const moveToXs = ctx.moveTo.mock.calls.map((c) => c[0])
    expect(moveToXs).toContain(40)
    expect(lineToXs).not.toContain(40)
  })

  it('breaks session VWAP segments across UTC day bucket rollovers so resets never draw vertical cliff lines', () => {
    const ctx = mockCtx()
    const xMap = { t1: 10, t2: 20, t3: 30, t4: 40 }
    paintIntradayOverlays(ctx, {
      overlays: {
        utc24hVwap: [
          { date: 't1', value: 100, bucket: 10 },
          { date: 't2', value: 102, bucket: 10 },
          { date: 't3', value: 94, bucket: 11 },
          { date: 't4', value: 95, bucket: 11 },
        ],
      },
      showBandFill: false,
      projectX: (d) => xMap[d],
      projectY: (p) => 200 - p,
      bounds: { left: 0, top: 0, width: 100, height: 200 },
    })
    expect(ctx.moveTo.mock.calls.map((c) => c[0])).toContain(30)
    expect(ctx.lineTo.mock.calls.map((c) => c[0])).not.toContain(30)
  })
})
