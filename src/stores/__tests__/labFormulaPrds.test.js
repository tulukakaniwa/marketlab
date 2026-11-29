import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { buildFormulaStudioState } from '../../domain/formula-research/formulaStudioQuery.js'
import { useLabStore } from '../labStore.js'

function makeRegimeCsv(pattern, count = 160) {
  const isDaily = pattern === 'daily-1d'
  const startMs = Date.UTC(2026, 2, 1, 0, 0, 0)
  const stepMs = isDaily ? 86_400_000 : 15 * 60_000
  const basePrice = 60_000
  let prev = basePrice
  const lines = ['date,open,high,low,close,volume']
  for (let i = 0; i < count; i += 1) {
    const ts = startMs + i * stepMs
    const date = isDaily ? new Date(ts).toISOString().slice(0, 10) : new Date(ts).toISOString()
    let targetClose = basePrice * (1 + 0.015 * Math.sin(i * 0.45))
    let lowMult = 0.996
    let highMult = 1.004
    let vol = 140
    if (pattern === 'pin-sniper') {
      targetClose = basePrice * (1 + 0.014 * Math.sin(i * 1.15))
      if (i === count - 16) targetClose = basePrice * 0.958
      if (i > count - 16 && i < count - 4) targetClose = basePrice * (0.963 + (0.04 * (i - (count - 16))) / 12)
    } else if (pattern === 'squeeze-breakout') {
      targetClose =
        i < count - 12 ? basePrice * (1 + 0.0012 * Math.sin(i * 0.6)) : basePrice * (1.038 + (i - (count - 12)) * 0.006)
      vol = i < count - 12 ? 60 : 320
    } else if (pattern === 'lp-range') {
      targetClose = basePrice * (1 + 0.003 * Math.sin(i * 0.45))
      lowMult = 0.9985
      highMult = 1.0015
      vol = 180
    } else if (pattern === 'waterfall-bear') {
      targetClose = basePrice * Math.pow(0.995, i)
      lowMult = 0.994
      highMult = 1.001
      vol = 220
    }
    const open = prev
    const close = Number(targetClose.toFixed(4))
    const high = Number(Math.max(open, close, Math.max(open, close) * highMult).toFixed(4))
    const low = Number(Math.min(open, close, Math.min(open, close) * lowMult).toFixed(4))
    prev = close
    lines.push(`${date},${open},${high},${low},${close},${vol}`)
  }
  return lines.join('\n')
}

describe('useLabStore().formulaPrds across 5 regimes & Studio rate parity', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear()
    }
  })

  it('preserves genuine missing-input before rows load and on zero-volatility flat series', () => {
    const lab = useLabStore()
    for (const prd of lab.formulaPrds) {
      expect(prd.scenarios.currentStatus).toBe('missing-input')
    }

    const flatCsv = [
      'date,open,high,low,close,volume',
      ...Array.from({ length: 40 }, (_, i) => {
        const dt = new Date(Date.UTC(2026, 2, 1) + i * 900_000).toISOString()
        return `${dt},100,100,100,100,100`
      }),
    ].join('\n')
    lab.importText(flatCsv, 'FLAT-15m')
    lab.source = { ...lab.source, id: 'crypto-FLATUSDT-15m', symbol: 'FLATUSDT', market: '加密', interval: '15m' }
    lab.setCursorIndex(lab.rows.length - 1)
    const exp = lab.formulaPrds.find((p) => p.id === 'exponential-delta-bands')
    expect(exp.scenarios.currentStatus).toBe('missing-input')
  })

  it('populates dimensionless bleed (< 0.05) and non-missing-input PRDs across all 5 regimes', () => {
    const regimes = [
      { id: 'pin-sniper', interval: '15m' },
      { id: 'squeeze-breakout', interval: '15m' },
      { id: 'lp-range', interval: '15m' },
      { id: 'waterfall-bear', interval: '15m' },
      { id: 'daily-1d', interval: '1d' },
    ]

    for (const reg of regimes) {
      const lab = useLabStore()
      lab.importText(makeRegimeCsv(reg.id), `BTC-${reg.id}`)
      lab.source = {
        ...lab.source,
        id: `crypto-BTCUSDT-${reg.interval}`,
        symbol: 'BTCUSDT',
        market: '加密',
        interval: reg.interval,
      }
      lab.setCursorIndex(lab.rows.length - 1)

      const prds = lab.formulaPrds
      const byId = Object.fromEntries(prds.map((p) => [p.id, p]))
      for (const id of [
        'exponential-delta-bands',
        'exact-convexity-bleed',
        'ou-barrier-passage',
        'conditional-ladder-weights',
      ]) {
        expect(byId[id].scenarios.currentStatus, `${reg.id} -> ${id}`).not.toBe('missing-input')
      }
      expect(Math.abs(byId['exact-convexity-bleed'].activePerspective.liveEdge)).toBeLessThan(0.05)
    }

    // Studio state also yields dimensionless exact bleed rate (< 0.05) when surface3d is null or present
    const rows = makeRegimeCsv('lp-range', 96)
      .split('\n')
      .slice(1)
      .map((line) => {
        const [date, open, high, low, close, volume] = line.split(',')
        return {
          date,
          timestamp: Date.parse(date),
          open: +open,
          high: +high,
          low: +low,
          close: +close,
          volume: +volume,
        }
      })
    const studio = buildFormulaStudioState({ rows, tradingDaysPerYear: 35040, interval: '15m', cursor: 95 })
    const studioBleed = studio.prdEvaluations.find((p) => p.id === 'exact-convexity-bleed')
    expect(Math.abs(studioBleed.activePerspective.liveEdge)).toBeLessThan(0.05)
    expect(studio.playbackFrames.at(-1).effectiveBleedRatePerBar).toBeLessThan(0.05)
  })
})
