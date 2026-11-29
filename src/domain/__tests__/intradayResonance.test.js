import { describe, expect, it } from 'vitest'
import { analyzeEthLpBundle } from '../market-impact/ethLpResearch.js'
import { analyzeEthOptionsBundle } from '../market-impact/ethOptionsResearch.js'
import { makeReplayFixture } from '../market-impact/__tests__/fixtures.js'
import { makeOptionsFixture } from '../market-impact/__tests__/optionsFixtures.js'
import { analyzeIntradayResonance, extractResonanceWallNodes } from '../strategy-planning/intradayResonance.js'

describe('R3.4 LP thick-wall & Options Gamma resonance', () => {
  it('excludes Burn liquidity removals and combines LP + Gamma support walls via probabilistic union', () => {
    const lpReport = analyzeEthLpBundle(makeReplayFixture())
    const optionsReport = analyzeEthOptionsBundle(makeOptionsFixture())
    expect(lpReport.status).toBe('verified')
    expect(optionsReport.status).toBe('ready')

    const extracted = extractResonanceWallNodes({
      lpReport,
      optionsReport,
      source: { symbol: 'ETHUSDT', market: '加密', interval: '1h' },
      lpOnchain: {
        hasTickLiquidity: true,
        ticks: [
          { lowerPrice: 1850, upperPrice: 1910, liquidityGross: 1200000 },
          { lowerPrice: 2100, upperPrice: 2200, liquidityGross: 400000 },
        ],
      },
      asOfTime: '2026-10-23T13:00:00.000Z',
    })

    // Fixture has both Mint and Burn events; Burn must be excluded from support nodes
    expect(extracted.burnNodesCount).toBeGreaterThan(0)
    expect(extracted.nodes.every((node) => node.action !== 'Burn')).toBe(true)

    const resonance = analyzeIntradayResonance({
      currentPrice: 2020,
      deltaLow: 1890,
      deltaHigh: 2150,
      lpReport,
      optionsReport,
      source: { symbol: 'ETHUSDT', market: '加密', interval: '1h' },
      lpOnchain: {
        hasTickLiquidity: true,
        ticks: [{ lowerPrice: 1860, upperPrice: 1920, liquidityGross: 1500000 }],
      },
      gammaWalls: [{ price: 1895, gamma: 0.004, openInterest: 500, label: 'ETH-1900-PUT Gamma' }],
      asOfTime: '2026-10-23T13:00:00.000Z',
    })

    expect(resonance.hasResonance).toBe(true)
    expect(resonance.isDualWallResonance).toBe(true)
    expect(resonance.resonanceTier).toBe('dual-wall')
    expect(resonance.lpMatches.length).toBeGreaterThan(0)
    expect(resonance.gammaMatches.length).toBeGreaterThan(0)
    const expectedJoint = 1 - (1 - resonance.lpResonanceStrength) * (1 - resonance.gammaResonanceStrength)
    expect(resonance.resonanceStrength).toBeCloseTo(expectedJoint, 12)
    expect(resonance.snrBoost).toBeCloseTo(1 + resonance.resonanceStrength, 12)
    expect(resonance.oddsBoost).toBeCloseTo(1 + resonance.resonanceStrength, 12)
    expect(resonance.corridor.tolerancePct).toBeCloseTo((2150 - 1890) / (2 * 1890), 12)
    expect(resonance.corridor.matchHigh).toBeLessThanOrEqual(2020)
    expect(resonance.executionAuthority).toBe('none')
  })

  it('Challenge 1 regression: enforces asset isolation, availableAt <= asOfMs, and unexpired/deduplicated option gamma', () => {
    const lpReport = analyzeEthLpBundle(makeReplayFixture())
    const optionsReport = analyzeEthOptionsBundle(makeOptionsFixture())
    const ethNodePrice = 2062.1843710194485

    // 1. BTCUSDT must never match ETH lpReport/optionsReport even when rows are omitted
    const btcMismatch = analyzeIntradayResonance({
      currentPrice: ethNodePrice * 1.05,
      deltaLow: ethNodePrice,
      deltaHigh: ethNodePrice * 1.15,
      lpReport,
      optionsReport,
      source: { symbol: 'BTCUSDT', market: '加密', interval: '1h' },
      asOfTime: '2026-10-23T13:00:00.000Z',
    })
    expect(btcMismatch.hasResonance).toBe(false)
    expect(btcMismatch.sourcesUsed).toEqual([])
    expect(btcMismatch.matchedNodes).toEqual([])

    // 2. Future snapshot (availableAt > asOfTime) must be blocked when rows are omitted
    const futureSnapshot = analyzeIntradayResonance({
      currentPrice: ethNodePrice * 1.05,
      deltaLow: ethNodePrice,
      deltaHigh: ethNodePrice * 1.15,
      lpReport: { ...lpReport, availableAt: '2026-10-24T00:00:00.000Z' },
      optionsReport: {
        ...optionsReport,
        summary: { ...optionsReport.summary, availableAt: '2026-10-24T00:00:00.000Z' },
      },
      source: { symbol: 'ETHUSDT', market: '加密', interval: '1h' },
      asOfTime: '2026-10-23T13:00:00.000Z',
    })
    expect(futureSnapshot.hasResonance).toBe(false)
    expect(futureSnapshot.sourcesUsed).toEqual([])

    // 3. Expired option contracts & duplicate trade rows for same instrumentName must not pollute gammaWeight
    const mixedAsOf = '2026-10-23T13:00:00.000Z'
    const mixedOptionsReport = {
      status: 'ready',
      summary: { availableAt: '2026-10-23T12:00:00.000Z' },
      tradeRows: [
        {
          id: 'live-1900-old',
          instrumentName: 'ETH-LIVE-1900-P',
          quality: 'ready',
          observedTradeValid: true,
          strikePriceUsd: 1900,
          openInterestEth: 10,
          amountEth: 1,
          tradeTime: '2026-10-23T10:00:00.000Z',
          tickerTime: '2026-10-23T11:50:00.000Z',
          expiry: '2027-03-26T08:00:00.000Z',
          greeks: { gamma: 0.001 },
        },
        {
          id: 'live-1900-dup',
          instrumentName: 'ETH-LIVE-1900-P',
          quality: 'ready',
          observedTradeValid: true,
          strikePriceUsd: 1900,
          openInterestEth: 10,
          amountEth: 2,
          tradeTime: '2026-10-23T11:00:00.000Z',
          tickerTime: '2026-10-23T11:55:00.000Z',
          expiry: '2027-03-26T08:00:00.000Z',
          greeks: { gamma: 0.001 },
        },
        {
          id: 'expired-1900',
          instrumentName: 'ETH-EXP-1900-P',
          quality: 'ready',
          observedTradeValid: true,
          strikePriceUsd: 1900,
          openInterestEth: 10000,
          amountEth: 5,
          tradeTime: '2026-10-20T10:00:00.000Z',
          tickerTime: '2026-10-20T11:00:00.000Z',
          expiry: '2026-10-22T08:00:00.000Z',
          greeks: { gamma: 0.1 },
        },
        {
          id: 'live-1800',
          instrumentName: 'ETH-LIVE-1800-P',
          quality: 'ready',
          observedTradeValid: true,
          strikePriceUsd: 1800,
          openInterestEth: 100,
          amountEth: 1,
          tradeTime: '2026-10-23T11:00:00.000Z',
          tickerTime: '2026-10-23T11:55:00.000Z',
          expiry: '2027-03-26T08:00:00.000Z',
          greeks: { gamma: 0.001 },
        },
      ],
    }

    const gammaCheck = analyzeIntradayResonance({
      currentPrice: 2020,
      deltaLow: 1900,
      deltaHigh: 2100,
      optionsReport: mixedOptionsReport,
      source: { symbol: 'ETHUSDT', market: '加密', interval: '1h' },
      asOfTime: mixedAsOf,
    })
    expect(gammaCheck.gammaMatches).toHaveLength(1)
    expect(gammaCheck.gammaMatches[0].gammaWeight).toBeCloseTo(0.01, 12)
    expect(gammaCheck.gammaMatches[0].intensity).toBeCloseTo(0.1, 12)
  })

  it('rejects Burn-only LP walls, walls above currentPrice, and falls back cleanly when no wall overlaps GetDelta.low', () => {
    const burnOnlyOverlay = {
      nodes: [
        {
          id: 'lp:Burn:100:200',
          kind: 'lp',
          action: 'Burn',
          price: 1890,
          lowerPrice: 1870,
          upperPrice: 1910,
          intensity: 1,
        },
      ],
    }
    const burnRes = analyzeIntradayResonance({
      currentPrice: 2000,
      deltaLow: 1890,
      impactOverlay: burnOnlyOverlay,
    })
    expect(burnRes.hasResonance).toBe(false)
    expect(burnRes.burnNodesCount).toBe(1)
    expect(burnRes.snrBoost).toBe(1)
    expect(burnRes.oddsBoost).toBe(1)

    // Wall strictly above currentPrice must not count as below-spot support
    const aboveSpot = analyzeIntradayResonance({
      currentPrice: 2000,
      deltaLow: 1995,
      deltaHigh: 2100,
      gammaWalls: [{ price: 2002, gamma: 0.01, openInterest: 1000 }],
    })
    expect(aboveSpot.hasResonance).toBe(false)

    const noOverlap = analyzeIntradayResonance({
      currentPrice: 2000,
      deltaLow: 1850,
      lpWalls: [{ lowerPrice: 2200, upperPrice: 2300, liquidity: 500000 }],
      gammaWalls: [{ price: 2400, gamma: 0.003, openInterest: 100 }],
    })
    expect(noOverlap.hasResonance).toBe(false)
    expect(noOverlap.resonanceTier).toBe('none')
    expect(noOverlap.matchedNodes).toEqual([])
    expect(noOverlap.snrBoost).toBe(1)
    expect(noOverlap.oddsBoost).toBe(1)

    const empty = analyzeIntradayResonance({ currentPrice: 2000, deltaLow: 1850 })
    expect(empty.status).toBe('no-wall-data')
    expect(empty.hasResonance).toBe(false)
  })
})
