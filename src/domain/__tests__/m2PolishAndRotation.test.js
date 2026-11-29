import { describe, expect, it } from 'vitest'
import { buildFormulaPath } from '../formula-research/path/formulaPath.js'
import { extractResonanceWallNodes } from '../strategy-planning/intradayResonance.js'
import { finalizeSpotTrade, openTrendAtOpen } from '../strategy-planning/makerLadderExecution.js'
import {
  ROTATION_PRESETS,
  evaluatePortfolioRotation,
  scoreRotationCandidate,
} from '../strategy-planning/portfolioRotationEngine.js'

function makeRows(count, { intervalMinutes = 60, basePrice = 100, amp = 0.02 } = {}) {
  const startMs = Date.parse('2026-03-01T00:00:00.000Z')
  let prev = basePrice
  return Array.from({ length: count }, (_, i) => {
    const ts = startMs + i * intervalMinutes * 60_000
    const close = Number((basePrice * (1 + amp * Math.sin(i * 0.45))).toFixed(4))
    const open = prev
    prev = close
    return {
      date: new Date(ts).toISOString(),
      timestamp: ts,
      open,
      high: Number((Math.max(open, close) * 1.004).toFixed(4)),
      low: Number((Math.min(open, close) * 0.996).toFixed(4)),
      close,
      volume: 120 + (i % 7) * 20,
    }
  })
}

describe('M2 low-severity polish & F15 rotation engine regressions', () => {
  it('intradayResonance selects overlay snapshot <= asOfTime instead of .at(-1), checks node.availableAt, and fails closed on invalid asOfTime', () => {
    const overlay = {
      path: [
        {
          completedAt: '2026-03-01T01:00:00.000Z',
          nodes: [
            {
              id: 'early',
              kind: 'lp',
              action: 'Mint',
              price: 2000,
              lowerPrice: 1990,
              upperPrice: 2010,
              intensity: 0.9,
            },
            {
              id: 'future-node',
              kind: 'lp',
              action: 'Mint',
              price: 2005,
              lowerPrice: 1995,
              upperPrice: 2015,
              intensity: 0.8,
              availableAt: '2026-03-01T02:00:00.000Z',
            },
          ],
        },
        {
          completedAt: '2026-03-01T03:00:00.000Z',
          nodes: [
            { id: 'late', kind: 'lp', action: 'Mint', price: 2100, lowerPrice: 2090, upperPrice: 2110, intensity: 1.0 },
          ],
        },
      ],
    }

    const at0130 = extractResonanceWallNodes({
      impactOverlay: overlay,
      asOfTime: '2026-03-01T01:30:00.000Z',
    })
    expect(at0130.nodes.map((n) => n.id)).toEqual(['early'])

    const invalidAsOf = extractResonanceWallNodes({
      impactOverlay: overlay,
      asOfTime: 'not-a-timestamp',
    })
    expect(invalidAsOf.nodes).toEqual([])
  })

  it('formulaPath propagates explicit invalid barsPerYear (0, -1, NaN) to invalid-bars-per-year while preserving omitted guard', () => {
    const rows = makeRows(40)
    for (const invalid of [0, -1, Number.NaN]) {
      const path = buildFormulaPath(rows, { barsPerYear: invalid })
      expect(path.at(-1).fieldStates.formulaHorizonSessions.context.reason).toBe('invalid-bars-per-year')
    }
    const omitted = buildFormulaPath(rows, {})
    expect(omitted.at(-1).fieldStates.deltaUpper.missingInputs).toContain('trading-days-per-year')
  })

  it('openTrendAtOpen emits initialStop + rebased 2.5R ratchetTrigger and finalizeSpotTrade preserves resonance', () => {
    const opened = openTrendAtOpen(
      {
        leg: 'session-squeeze-breakout',
        legLabel: '压缩突破',
        side: 'buy',
        signalClose: 100,
        stopPrice: 97,
        targetPrice: null,
        displayTarget: 108,
        trailMode: 'uncapped-cost-low-close',
        ratchetTrigger: 107.5,
        ratchetLockFraction: 0.15,
        resonance: { hasResonance: true, oddsBoost: 1.4 },
      },
      { date: '2026-03-01T01:00:00.000Z', open: 101, high: 102, low: 100, close: 101.5 },
      10,
      0.001,
    )
    expect(opened.initialStop).toBe(97)
    expect(opened.ratchetTrigger).toBeCloseTo(101 + 2.5 * (101 - 97), 9)

    const closed = finalizeSpotTrade(opened, {
      exitIndex: 12,
      exitDate: '2026-03-01T03:00:00.000Z',
      exitPrice: 106,
      reason: '趋势止盈',
      heldSessions: 3,
    })
    expect(closed.resonance).toEqual({ hasResonance: true, oddsBoost: 1.4 })
    expect(closed.initialStop).toBe(97)
  })

  it('portfolioRotationEngine supports intraday barsPerYear without tradingDaysPerYear, rejects invalid barsPerYear, and scores strictly by (E[Upside]-2f)/H', () => {
    expect(ROTATION_PRESETS.some((p) => p.id === 'crypto-intraday-1h' && p.barsPerYear === 8760)).toBe(true)
    expect(ROTATION_PRESETS.some((p) => p.id === 'crypto-intraday-15m' && p.barsPerYear === 35040)).toBe(true)

    expect(scoreRotationCandidate({ signalClose: 100, targetPrice: 104, horizonBars: 8 }, 0.001)).toBeCloseTo(
      (0.04 - 0.002) / 8,
      12,
    )
    expect(scoreRotationCandidate({ signalClose: 100, targetPrice: null, horizonBars: 8 }, 0.001)).toBe(0)

    const invalidUniverse = [{ symbol: 'BTCUSDT', barsPerYear: -10, rows: makeRows(60) }]
    expect(evaluatePortfolioRotation({ universe: invalidUniverse }).status).toBe('empty')

    const validUniverse = ['BTCUSDT', 'ETHUSDT'].map((symbol, idx) => ({
      symbol,
      market: '加密',
      interval: '1h',
      barsPerYear: 8760,
      rows: makeRows(60, { basePrice: 100 * (idx + 1) }),
    }))
    const res = evaluatePortfolioRotation({ universe: validUniverse, maxSlots: 2 })
    expect(res.status).toBe('ready')
    expect(res.assetCount).toBe(2)
  })
})
