import { describe, expect, it } from 'vitest'
import { buildIntradayChartOverlays } from '../research-visualization/intradayChartOverlays.js'

describe('buildIntradayChartOverlays', () => {
  const rows = [
    { date: '2026-10-23T00:00:00.000Z', timestamp: Date.UTC(2026, 9, 23, 0, 0), close: 60000 },
    { date: '2026-10-23T00:15:00.000Z', timestamp: Date.UTC(2026, 9, 23, 0, 15), close: 60100 },
  ]
  const microstructure = [
    { utc24hVwap: 59950, utc24hUpper: 60200, utc24hLower: 59700, funding8hVwap: 59980 },
    { utc24hVwap: 60010, utc24hUpper: 60260, utc24hLower: 59760, funding8hVwap: 60030 },
  ]

  it('assembles VWAP curves, sqrt(P) maker rungs, resonance corridor, and provenance metadata', () => {
    const out = buildIntradayChartOverlays({
      rows,
      microstructure,
      chartStrategy: {
        latestSignal: {
          rungs: [
            { limitPrice: 59800, weight: 0.25 },
            { limitPrice: 59400, weight: 0.35 },
            { limitPrice: 59000, weight: 0.4 },
          ],
        },
        resonance: {
          status: 'ready',
          hasResonance: true,
          resonanceTier: 'dual-wall',
          resonanceStrength: 0.85,
          oddsBoost: 1.85,
          corridor: { deltaLow: 59500, matchLow: 59300, matchHigh: 59700 },
          sourcesUsed: ['lp', 'options'],
        },
      },
      orderLadderDiagnostics: {
        orders: [
          { sqrtPassage: { fillBeforeTargetProb: 0.62 } },
          { sqrtPassage: { fillBeforeTargetProb: 0.44 } },
          { sqrtPassage: { fillBeforeTargetProb: 0.28 } },
        ],
      },
      overlays: { sessionVwap: true, funding8hVwap: true, makerLadder: true, resonanceOverlay: true },
      source: { mode: 'live', spotSource: 'binance-spot-vision', perpSource: 'binance-fapi' },
    })

    expect(out.utc24hVwap).toHaveLength(2)
    expect(out.funding8hVwap).toHaveLength(2)
    expect(out.makerRungs).toHaveLength(3)
    expect(out.makerRungs[0]).toMatchObject({ price: 59800, weight: 0.25, fillBeforeTargetProb: 0.62 })
    expect(out.resonanceZone.hasResonance).toBe(true)
    expect(out.provenance).toMatchObject({
      dataMode: 'live',
      claimClass: 'research-only',
      executionAuthority: 'none',
      hasResonance: true,
    })
  })

  it('respects overlay toggle switches and falls back to orderLadderDiagnostics rungs', () => {
    const out = buildIntradayChartOverlays({
      rows,
      microstructure,
      orderLadderDiagnostics: {
        orders: [{ sqrtPrice: 59900, makerWeight: 0.25, sqrtPassage: { fillBeforeTargetProb: 0.55 } }],
      },
      overlays: { sessionVwap: false, funding8hVwap: false, makerLadder: true, resonanceOverlay: false },
      source: { mode: 'fallback', fallbackReason: 'offline' },
    })

    expect(out.utc24hVwap).toEqual([])
    expect(out.funding8hVwap).toEqual([])
    expect(out.makerRungs).toHaveLength(1)
    expect(out.resonanceZone).toBeNull()
    expect(out.provenance.dataMode).toBe('fallback')
    expect(out.provenance.ladderSource).toBe('order-ladder-diagnostics')
  })

  it('pushes utc24hUpper and utc24hLower only when both bands are positive to preserve alignment (T4.4)', () => {
    const rows3 = [
      { date: '2026-10-23T00:00:00.000Z', timestamp: Date.UTC(2026, 9, 23, 0, 0), close: 60000 },
      { date: '2026-10-23T00:15:00.000Z', timestamp: Date.UTC(2026, 9, 23, 0, 15), close: 60100 },
      { date: '2026-10-23T00:30:00.000Z', timestamp: Date.UTC(2026, 9, 23, 0, 30), close: 60200 },
    ]
    const microAsymmetric = [
      { utc24hVwap: 59950, utc24hUpper: 60200, utc24hLower: 59700, funding8hVwap: 59980 },
      { utc24hVwap: 60010, utc24hUpper: 60260, utc24hLower: 0, funding8hVwap: 60030 },
      { utc24hVwap: 60090, utc24hUpper: 60340, utc24hLower: 59840, funding8hVwap: 60110 },
    ]
    const out = buildIntradayChartOverlays({
      rows: rows3,
      microstructure: microAsymmetric,
      overlays: { sessionVwap: true },
    })
    expect(out.utc24hVwap).toHaveLength(3)
    expect(out.utc24hUpper).toHaveLength(2)
    expect(out.utc24hLower).toHaveLength(2)
    expect(out.utc24hUpper.map((p) => p.timestamp)).toEqual(out.utc24hLower.map((p) => p.timestamp))
  })

  it('preserves explicit zero weights (blocked rungs), bidirectional sell side, stop/target lines, and v2 fallback', () => {
    const out = buildIntradayChartOverlays({
      rows,
      microstructure,
      chartStrategy: {
        latestSignal: {
          side: 'sell',
          stopPrice: 60900,
          targetPrice: 59400,
          rungs: [
            { limitPrice: 60200, weight: 0.6, side: 'sell', conditionalWinProb: 0.64, netMarginalExpectation: 0.012 },
            { limitPrice: 60500, weight: 0.4, side: 'sell', conditionalWinProb: 0.58, netMarginalExpectation: 0.008 },
            {
              limitPrice: 60800,
              weight: 0,
              side: 'sell',
              blocked: true,
              conditionalWinProb: 0.31,
              netMarginalExpectation: -0.004,
            },
          ],
        },
      },
      overlays: { makerLadder: true, resonanceOverlay: true },
    })

    expect(out.activeSide).toBe('sell')
    expect(out.stopLine).toMatchObject({ price: 60900, side: 'sell' })
    expect(out.targetLine).toMatchObject({ price: 59400, side: 'sell' })
    expect(out.makerRungs[2]).toMatchObject({
      price: 60800,
      side: 'sell',
      weight: 0,
      blocked: true,
      conditionalWinProb: 0.31,
      netMarginalExpectation: -0.004,
    })
    expect(out.provenance.resonanceSource).toBe('exp-delta-corridor-watch')
  })
})
