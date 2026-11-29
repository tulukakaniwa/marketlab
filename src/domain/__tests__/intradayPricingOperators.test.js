import { describe, expect, it } from 'vitest'
import {
  bachelierCarryOption,
  blackScholes,
  deriveFiniteQuantileHorizon,
  deviationScore,
  getDeltaBandCurvature,
  getDeltaBandCurvatureBleed,
  getDeltaBandValue,
  getDeltaBands,
  invertDeltaBand,
  meanReversionHalfLife,
} from '../formulas/core.js'
import { buildFormulaPath } from '../formula-research/path/formulaPath.js'
import { resolveFormulaPathHorizon } from '../formula-research/path/formulaPathHorizon.js'
import { buildCostPath, buildMarketStatePath } from '../market-data/cost.js'
import { resolveBarsPerYear } from '../market-data/tdpy.js'
import { buildDailyReplay } from '../replay/dailyReplay.js'
import { buildExecutableContext } from '../strategy-planning/orderPlanContext.js'
import { buildEntryTiming } from '../strategy-planning/orderPlanTiming.js'

function makeIntradaySeries(count, intervalMinutes = 15) {
  const startMs = Date.UTC(2026, 6, 1, 0, 0, 0)
  let x = 0
  return Array.from({ length: count }, (_, idx) => {
    const ts = startMs + idx * intervalMinutes * 60000
    const shock = 4.5 * Math.sin(idx * 0.55) + 2.2 * Math.cos(idx * 1.07)
    x = 0.88 * x + shock
    const close = 100 + x
    return {
      date: new Date(ts).toISOString(),
      timestamp: ts,
      open: close - 0.5,
      high: close + 1.2,
      low: close - 1.2,
      close,
      volume: 500 + (idx % 12) * 40,
    }
  })
}

describe('R2 intraday pricing operators & barsPerYear unification', () => {
  it('scales tau, GetDelta bands, invertDeltaBand, and curvature bleed across 1m/5m/15m/1h/4h/1d', () => {
    const intervals = [
      { id: '1m', horizonBars: 1440, expectedBarsPerYear: 525600 },
      { id: '5m', horizonBars: 288, expectedBarsPerYear: 105120 },
      { id: '15m', horizonBars: 96, expectedBarsPerYear: 35040 },
      { id: '1h', horizonBars: 24, expectedBarsPerYear: 8760 },
      { id: '4h', horizonBars: 6, expectedBarsPerYear: 2190 },
      { id: '1d', horizonBars: 1, expectedBarsPerYear: 365 },
    ]
    const entryPrice = 2000
    const iv = 0.72
    const deltaSlope = 0.35

    const dailyMeta = resolveBarsPerYear({ sample: { symbol: 'BTCUSDT', market: '加密' }, interval: '1d' })
    const dailyBand = getDeltaBands({
      entryPrice,
      horizonBars: 1,
      iv,
      deltaSlope,
      barsPerYear: dailyMeta.barsPerYear,
      tradingDaysPerYear: dailyMeta.tradingDaysPerYear,
    })

    for (const spec of intervals) {
      const meta = resolveBarsPerYear({ sample: { symbol: 'BTCUSDT', market: '加密' }, interval: spec.id })
      expect(meta.barsPerYear).toBe(spec.expectedBarsPerYear)

      const band = getDeltaBands({
        entryPrice,
        horizonBars: spec.horizonBars,
        iv,
        deltaSlope,
        barsPerYear: meta.barsPerYear,
        tradingDaysPerYear: meta.tradingDaysPerYear,
      })
      expect(band).not.toBeNull()
      expect(band.barsPerYear).toBe(spec.expectedBarsPerYear)
      expect(band.tau).toBeCloseTo(1 / (365 * 2 * Math.PI), 12)
      expect(band.long.low).toBeCloseTo(dailyBand.long.low, 10)
      expect(band.long.high).toBeCloseTo(dailyBand.long.high, 10)
      expect(band.long.cost).toBeCloseTo(dailyBand.long.cost, 10)
      expect(band.barVol).toBeCloseTo(iv / Math.sqrt(spec.expectedBarsPerYear), 12)

      // Curvature bleed scales inversely with barsPerYear (constant daily bleed over 1 day of bars)
      expect(band.long.curvatureBleedPerBar * spec.horizonBars).toBeCloseTo(dailyBand.long.curvatureBleedPerBar, 10)

      // Exact round-trip inversion back to iv and deltaSlope
      const inverted = invertDeltaBand({
        lowerPrice: band.long.low,
        upperPrice: band.long.high,
        entryPrice,
        horizonBars: spec.horizonBars,
        barsPerYear: meta.barsPerYear,
        tradingDaysPerYear: meta.tradingDaysPerYear,
        realizedVol: iv,
      })
      expect(inverted).not.toBeNull()
      expect(inverted.impliedVol).toBeCloseTo(iv, 10)
      expect(inverted.impliedDeltaSlope).toBeCloseTo(deltaSlope, 10)
      expect(inverted.tau).toBeCloseTo(band.tau, 12)
      expect(inverted.barsPerYear).toBe(spec.expectedBarsPerYear)
    }
  })

  it('prefers barsPerYear over tradingDaysPerYear and rejects explicitly invalid barsPerYear', () => {
    const bands = getDeltaBands({
      entryPrice: 100,
      horizonBars: 24,
      iv: 0.8,
      deltaSlope: 0.3,
      barsPerYear: 8760,
      tradingDaysPerYear: 365,
    })
    expect(bands.barsPerYear).toBe(8760)
    expect(bands.tau).toBeCloseTo(24 / (8760 * 2 * Math.PI), 12)
    expect(
      getDeltaBands({
        entryPrice: 100,
        horizonBars: 24,
        iv: 0.8,
        deltaSlope: 0.3,
        barsPerYear: 0,
        tradingDaysPerYear: 365,
      }),
    ).toBeNull()
    expect(
      blackScholes({
        entryPrice: 100,
        strikePrice: 105,
        timeToExpirySessions: 24,
        iv: 0.6,
        barsPerYear: 8760,
        tradingDaysPerYear: 365,
      }).barsPerYear,
    ).toBe(8760)
    expect(
      bachelierCarryOption({
        entryPrice: 100,
        strikePrice: 100,
        timeToExpirySessions: 24,
        normalVol: 40,
        barsPerYear: 8760,
        tradingDaysPerYear: 365,
      }).barsPerYear,
    ).toBe(8760)
  })

  it('keeps getDeltaBandCurvature scalar and computes exact single-bar negative convexity bleed', () => {
    const price = 2000
    const cost = 2000
    const ratio = 1.25
    const curvature = getDeltaBandCurvature({ price, cost, ratio })
    expect(typeof curvature).toBe('number')
    expect(curvature).toBeLessThan(0)
    expect(getDeltaBandCurvature({ price: 1400, cost, ratio })).toBe(0)

    const annualVol = 0.8
    const barsPerYear = 8760
    const bleed = getDeltaBandCurvatureBleed({
      price,
      cost,
      ratio,
      annualVol,
      barsPerYear,
    })
    expect(bleed.status).toBe('ok')
    expect(bleed.inRange).toBe(true)
    const sigmaBar = annualVol / Math.sqrt(barsPerYear)
    const expectedBleed = 0.5 * Math.abs(curvature) * price * price * sigmaBar * sigmaBar
    expect(bleed.bleedPerBar).toBeCloseTo(expectedBleed, 12)
    expect(bleed.bleedRatePerBar).toBeCloseTo(expectedBleed / price, 12)

    // Verify finite-difference second-order curvature identity: V(P(1+h)) + V(P(1-h)) - 2V(P) ≈ V''(P) P^2 h^2
    const h = 1e-4
    const v0 = getDeltaBandValue({ price, cost, ratio })
    const vUp = getDeltaBandValue({ price: price * (1 + h), cost, ratio })
    const vDn = getDeltaBandValue({ price: price * (1 - h), cost, ratio })
    const secondDiff = vUp + vDn - 2 * v0
    expect(Math.abs(secondDiff) / 2).toBeCloseTo(0.5 * Math.abs(curvature) * price * price * h * h, 8)
  })

  it('wires barsPerYear through buildMarketStatePath and buildFormulaPath with intraday funding carry', () => {
    const rows = makeIntradaySeries(120, 15)
    const states = buildMarketStatePath(rows, { barsPerYear: 35040, tradingDaysPerYear: 365 })
    expect(states).toHaveLength(120)
    expect(states.at(-1).barsPerYear).toBe(35040)
    expect(states.at(-1).modelContext.tradingDaysPerYear).toBe(35040)

    const path = buildFormulaPath(rows, {
      interval: '15m',
      barsPerYear: 35040,
      tradingDaysPerYear: 365,
      deltaSlope: 0.3,
      perpTwap: 100.5,
      spotTwap: 100,
      fundingPositionSide: 'short',
      recoveryNotionalBasis: 'cycle-start-quote-notional',
      fundingNotionalBasis: 'cycle-start-quote-notional',
    })
    expect(path).toHaveLength(120)
    const eligiblePoint = path.find((p) => Number.isFinite(p.deltaLower))
    expect(eligiblePoint).toBeTruthy()
    expect(eligiblePoint.barsPerYear).toBe(35040)
    expect(eligiblePoint.deltaCurvature).toBeLessThan(0)
    expect(eligiblePoint.deltaCurvatureBleedPerBar).toBeGreaterThan(0)
    expect(eligiblePoint.fieldStates.netCarry.context.sessionCalendarId).toBe('CRYPTO-UTC-8H')
    expect(eligiblePoint.fieldStates.netCarry.context.sessionDurationHours).toBe(0.25)
  })

  it('enforces monotonic AR(1) 0<rho<1 and Theorem 1 finite quantile 0<q<1 with period-vol Z', () => {
    const arMono = meanReversionHalfLife({ costDistanceSeries: [0.08, 0.06, 0.045, 0.03375, 0.0253125] })
    expect(arMono.isMonotonicDecay).toBe(true)
    expect(arMono.arCoefficient).toBeCloseTo(0.75, 10)
    expect(arMono.halfLifeBars).toBeCloseTo(Math.log(2) / -Math.log(0.75), 10)

    const arOsc = meanReversionHalfLife({ costDistanceSeries: [0.08, -0.04, 0.02, -0.01, 0.005] })
    expect(arOsc.isMonotonicDecay).toBe(false)
    expect(arOsc.decayMode).toBe('oscillating-decay')

    // Reject q = 1 (infinite horizon) and q <= 0 / out of [0.60, 0.75]
    expect(
      deriveFiniteQuantileHorizon({
        entryPrice: 92,
        anchorPrice: 100,
        recoveryFraction: 1,
        halfLifeBars: 8,
      }),
    ).toMatchObject({ eligible: false, status: 'model-gate-failed', reason: 'asymptotic-quantile-horizon-infinite' })

    expect(
      deriveFiniteQuantileHorizon({
        entryPrice: 92,
        anchorPrice: 100,
        recoveryFraction: 0.5,
        halfLifeBars: 8,
        minQuantile: 0.6,
        maxQuantile: 0.75,
      }),
    ).toMatchObject({ eligible: false, status: 'model-gate-failed', reason: 'invalid-recovery-quantile' })

    const finite = deriveFiniteQuantileHorizon({
      entryPrice: 92,
      anchorPrice: 100,
      recoveryFraction: 0.68,
      halfLifeBars: 8,
      annualVol: 0.8,
      barsPerYear: 35040,
      minQuantile: 0.6,
      maxQuantile: 0.75,
    })
    expect(finite.eligible).toBe(true)
    expect(finite.targetPrice).toBeCloseTo(92 + 0.68 * (100 - 92), 12)
    expect(finite.horizonBars).toBe(Math.ceil(8 * (Math.log(1 / (1 - 0.68)) / Math.log(2))))
    const dev = deviationScore({
      costDistance: (92 - 100) / 100,
      annualVol: 0.8,
      horizonBars: finite.horizonBars,
      barsPerYear: 35040,
    })
    expect(finite.zScore).toBeCloseTo(dev.z, 12)
  })

  it('Challenge 2 regression: rejects invalid barsPerYear (0, -1, NaN, -Infinity) across formulaPath, orderPlanContext, formulaPathHorizon, dailyReplay, and orderPlanTiming without falling back to 365', () => {
    const rows = makeIntradaySeries(30, 15)
    const market = buildMarketStatePath(rows, 365).at(-1)
    const costPath = buildCostPath(rows, null, 365)
    const costDistancePath = costPath.map((c, idx) => (rows[idx].close - c.anchor) / c.anchor)

    for (const bad of [0, -1, Number.NaN, Number.NEGATIVE_INFINITY]) {
      const path = buildFormulaPath(rows, { barsPerYear: bad, tradingDaysPerYear: 365, deltaSlope: 0.3 })
      expect(path.every((pt) => pt.barsPerYear === null && pt.deltaUpper === null)).toBe(true)

      const ctx = buildExecutableContext({
        market,
        input: {
          entryPrice: market.markPrice,
          formulaHorizonSessions: 10,
          iv: 0.6,
          deltaSlope: 0.3,
          barsPerYear: bad,
          tradingDaysPerYear: 365,
        },
      })
      expect(ctx.inputs.barsPerYear).toBeNull()
      expect(ctx.deltaBands).toBeNull()

      const hz = resolveFormulaPathHorizon({
        rows,
        index: rows.length - 1,
        costPath,
        costDistancePath,
        barsPerYear: bad,
        tdpy: 365,
      })
      expect(hz.eligible).toBe(false)
      expect(hz.reason).toBe('invalid-bars-per-year')

      const replay = buildDailyReplay(rows, {
        deltaSlope: 0.3,
        capital: 10000,
        replayFeeRate: 0.001,
        iv: 0.6,
        barsPerYear: bad,
        tradingDaysPerYear: 365,
      })
      expect(replay.status).toBe('missing-trading-days-per-year')

      const timing = buildEntryTiming(
        { ...market, markPrice: market.costLow * 0.98, costDistance: -0.05 },
        {
          long: { low: market.costLow * 0.9, cost: market.costAnchor, high: market.costHigh },
          short: { low: 90, cost: 100, high: 110 },
        },
        undefined,
        {
          formulaHorizonSessions: 10,
          formulaHorizonSide: 'long',
          horizonAnchorPrice: market.costAnchor,
          horizonTargetPrice: market.costLow,
          horizonHalfLifeSessions: 8,
          iv: 0.6,
          barsPerYear: bad,
          tradingDaysPerYear: 365,
        },
      )
      expect(timing.side).toBeNull()
      expect(timing.missingInputs).toContain('trading-days-per-year')
    }

    // Non-crypto stock intraday interval extracts intervalMinutes without hardcoding crypto basis
    const us1hMeta = resolveBarsPerYear({ sample: { symbol: 'NVDA', market: '美股' }, interval: '1h' })
    const usPath = buildFormulaPath(makeIntradaySeries(120, 60), {
      interval: '1h',
      barsPerYear: us1hMeta.barsPerYear,
      tradingDaysPerYear: us1hMeta.tradingDaysPerYear,
      deltaSlope: 0.3,
      perpTwap: 100.5,
      spotTwap: 100,
      fundingPositionSide: 'short',
      recoveryNotionalBasis: 'cycle-start-quote-notional',
      fundingNotionalBasis: 'cycle-start-quote-notional',
    })
    const validUsPoint = usPath.find((p) => Number.isFinite(p.deltaLower))
    expect(validUsPoint).toBeTruthy()
    expect(validUsPoint.barsPerYear).toBe(1638)
    expect(validUsPoint.fieldStates.netCarry.context.sessionDurationHours).toBe(1)
  })
})
