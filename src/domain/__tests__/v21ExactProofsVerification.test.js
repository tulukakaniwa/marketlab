import { describe, expect, it } from 'vitest'
import {
  concentratedLpDerivative,
  concentratedLpValue,
  decomposeAnchoredMeanReversion,
  gaussianDeadbandAttenuation,
  getExponentialDeltaBands,
  integrateTrapezoid,
  invertExponentialDeltaBand,
  mobiusReciprocalDelta,
  neutralSelfDualDelta,
  normalPdf,
  solveOuBarrierPassage,
  solveTailAwareWoodburyPrecision,
  solveWoodburyPrecision,
} from '../formulas/core.js'
import { buildYangZhangVolatilityPath, kishWeight, optimalWeightedYzK } from '../market-data/yangZhangVolatility.js'
import {
  createOnlineOrthogonalMrTracker,
  stepOnlineOrthogonalMr,
} from '../formula-research/formulaStudioPlaybackHelpers.js'
import { optimizeConditionalLadderWeights } from '../strategy-planning/conditionalLadderOptimizer.js'

describe('v2.1 Formal Mathematical Proofs — Step-by-Step Mechanical Verification', () => {
  it('Proof 1 (West-Welford & Trace-Optimal k*_w): exact batch equivalence and equal-weight Yang-Zhang reduction', () => {
    // 1a. optimalWeightedYzK(1/n, 1/n^2) === kishWeight(n) identically for all n >= 2
    for (const n of [2, 5, 16, 45, 250]) {
      expect(optimalWeightedYzK(1 / n, 1 / (n * n))).toBeCloseTo(kishWeight(n), 14)
    }

    // 1b. West (1979) streaming recurrence M_{2,t} === sum_{i=1}^t beta^{t-i} (c_i - c_bar_w)^2 to < 1e-13
    const rows = Array.from({ length: 32 }, (_, i) => {
      const open = 100 + 2 * Math.sin(i * 0.37)
      const close = open * Math.exp(0.015 * Math.cos(i * 0.53))
      return {
        date: `2026-03-${String((i % 28) + 1).padStart(2, '0')}`,
        open,
        high: Math.max(open, close) * 1.012,
        low: Math.min(open, close) * 0.989,
        close,
        volume: 100 + i * 7,
      }
    })
    const hl = 12
    const beta = Math.pow(2, -1 / hl)
    const yzPath = buildYangZhangVolatilityPath(rows, { barsPerYear: 365, halfLifeBars: hl })

    const cSeries = rows.map((r) => Math.log(r.close / r.open))
    let wSum = 0
    let w2Sum = 0
    let w3Sum = 0
    let wcSum = 0
    const T = rows.length
    for (let i = 0; i < T; i += 1) {
      const w = Math.pow(beta, T - 1 - i)
      wSum += w
      w2Sum += w * w
      w3Sum += w * w * w
      wcSum += w * cSeries[i]
    }
    const meanBatch = wcSum / wSum
    let m2Batch = 0
    for (let i = 0; i < T; i += 1) {
      const w = Math.pow(beta, T - 1 - i)
      m2Batch += w * Math.pow(cSeries[i] - meanBatch, 2)
    }
    const nTime = (wSum * wSum) / w2Sum
    const exactOcVar = (nTime / (nTime - 1)) * (m2Batch / wSum)
    const last = yzPath.at(-1)
    expect(last.openCloseVar).toBeCloseTo(exactOcVar, 13)
    expect(last.s2).toBeCloseTo(w2Sum / (wSum * wSum), 14)
    expect(last.s3).toBeCloseTo(w3Sum / (wSum * wSum * wSum), 14)
    expect(last.k).toBeCloseTo(optimalWeightedYzK(last.s2, last.s3), 14)
  })

  it('Proof 2 (Uniswap v3 Virtual Reserves & Möbius Reciprocal Involution): V_prime(P0) === d and I_r(I_r(d)) === d', () => {
    const P0 = 100
    for (const iv of [0.25, 0.85, 3.2]) {
      for (const d of [0, 0.18, 0.3, 0.5, 0.77, 1]) {
        const bands = getExponentialDeltaBands({ entryPrice: P0, horizonBars: 30, iv, deltaSlope: d, barsPerYear: 365 })
        const r = bands.longRatio

        // Exact virtual reserve identity at P0 inside (L, U)
        if (d > 0 && d < 1) {
          expect(concentratedLpDerivative(P0, bands.long.cost, r)).toBeCloseTo(d, 12)
          expect(concentratedLpDerivative(P0, bands.short.cost, r) - 1).toBeCloseTo(-d, 12)
        }
        const L = Math.sqrt(bands.long.cost * r) / (r - 1)
        const xRes = d === 0 ? 0 : d === 1 ? 1 : L * (1 / Math.sqrt(P0) - 1 / Math.sqrt(bands.long.high))
        const yRes = d === 0 ? bands.long.cost : d === 1 ? 0 : L * (Math.sqrt(P0) - Math.sqrt(bands.long.low))
        expect(P0 * xRes + yRes).toBeCloseTo(concentratedLpValue(P0, bands.long.cost, r), 10)

        // Exact Möbius reciprocal involution I_r(d) = (1 - d) / (d*(r - 1) + 1)
        const dRecip = mobiusReciprocalDelta(d, r)
        expect(mobiusReciprocalDelta(dRecip, r)).toBeCloseTo(d, 14)
        const recipLower = (P0 * P0) / bands.long.high
        const recipUpper = (P0 * P0) / bands.long.low
        const invRecip = invertExponentialDeltaBand({
          lower: recipLower,
          upper: recipUpper,
          entryPrice: P0,
          horizonBars: 30,
          barsPerYear: 365,
        })
        expect(invRecip.ivImplied).toBeCloseTo(iv, 11)
        expect(invRecip.impliedDeltaLong).toBeCloseTo(dRecip, 11)
      }

      // Unique self-dual fixed point d*(r) = 1 / (sqrt(r) + 1) <=> C_long(P0, d*, r) === P0
      const base = getExponentialDeltaBands({ entryPrice: P0, horizonBars: 30, iv, deltaSlope: 0.5, barsPerYear: 365 })
      const dStar = neutralSelfDualDelta(base.longRatio)
      expect(mobiusReciprocalDelta(dStar, base.longRatio)).toBeCloseTo(dStar, 14)
      const selfDual = getExponentialDeltaBands({
        entryPrice: P0,
        horizonBars: 30,
        iv,
        deltaSlope: dStar,
        barsPerYear: 365,
      })
      expect(selfDual.long.cost).toBeCloseTo(P0, 11)
      expect((P0 * P0) / selfDual.long.high).toBeCloseTo(selfDual.long.low, 10)
    }
  })

  it('Proof 3 (Meyer-Itô-Lévy & Gaussian Deadband Psi(eta)): integration-by-parts quadrature & large-eta continued-fraction exactness', () => {
    expect(gaussianDeadbandAttenuation(0)).toBe(1)
    for (const eta of [0.1, 0.5, 1.2, 2.5, 4.0, 6.0]) {
      const quad = integrateTrapezoid((x) => 2 * (x - eta) * (x - eta) * normalPdf(x), eta, eta + 12, 6000)
      expect(Math.abs(gaussianDeadbandAttenuation(eta) - quad) / quad).toBeLessThan(1e-6)
    }
    // Seamless C^infty continuity across eta = 1.5 Kummer-to-Laplace CF switchover and large-eta positivity
    const left15 = gaussianDeadbandAttenuation(1.499999)
    const right15 = gaussianDeadbandAttenuation(1.500001)
    expect(left15).toBeGreaterThan(right15)
    expect(Math.abs(left15 - right15) / left15).toBeLessThan(1e-5)
    expect(gaussianDeadbandAttenuation(15)).toBeGreaterThan(0)
  })

  it('Proof 4 (Stambaugh-Kendall Bivariate Bias): static-anchor Kendall reduction, noiseless exactness, and online-batch identity', () => {
    // 4a. Static anchor A_t === 100 => stambaughGamma === 1 and kappa_{P,adj} === (T * kappa_P - 4) / (T - 3)
    const anchors = Array.from({ length: 40 }, () => 100)
    const prices = [92]
    for (let t = 1; t < 40; t += 1) {
      prices.push(100 * Math.exp(0.82 * Math.log(prices[t - 1] / 100) + 0.015 * Math.sin(t * 1.3)))
    }
    const staticMr = decomposeAnchoredMeanReversion({ priceSeries: prices, anchorSeries: anchors })
    const T = staticMr.transitionCount
    expect(staticMr.stambaughGamma).toBeCloseTo(1, 12)
    expect(staticMr.kappaPAdj).toBeCloseTo((T * staticMr.kappaP - 4) / (T - 3), 12)

    // 4b. Noiseless deterministic trajectory => SSE_u === 0 => zero stochastic regressor bias (kappaPAdj === kappaP)
    const detPrices = Array.from({ length: 25 }, (_, t) => 100 * Math.exp(-0.12 * Math.pow(0.85, t)))
    const detMr = decomposeAnchoredMeanReversion({ priceSeries: detPrices, anchorSeries: anchors.slice(0, 25) })
    expect(detMr.stambaughGamma).toBe(0)
    expect(detMr.kappaPAdj).toBeCloseTo(detMr.kappaP, 13)

    // 4c. Online O(1) tracker matches batch OLS + Stambaugh-Kendall to < 1e-13 on coupled moving anchor
    const movAnchors = [100]
    for (let t = 1; t < 40; t += 1) {
      movAnchors.push(
        movAnchors[t - 1] * Math.exp(0.08 * Math.log(prices[t - 1] / movAnchors[t - 1]) + 0.002 * Math.cos(t)),
      )
    }
    const batchCoupled = decomposeAnchoredMeanReversion({ priceSeries: prices, anchorSeries: movAnchors })
    const tracker = createOnlineOrthogonalMrTracker()
    let streamCoupled = null
    for (let t = 0; t < 40; t += 1) {
      streamCoupled = stepOnlineOrthogonalMr(tracker, prices[t], movAnchors[t])
    }
    expect(streamCoupled.kappaP).toBeCloseTo(batchCoupled.kappaP, 13)
    expect(streamCoupled.kappaA).toBeCloseTo(batchCoupled.kappaA, 13)
    expect(streamCoupled.stambaughGamma).toBeCloseTo(batchCoupled.stambaughGamma, 12)
    expect(streamCoupled.kappaPAdj).toBeCloseTo(batchCoupled.kappaPAdj, 13)
  })

  it('Proof 5 (Log-Coordinate OU Solver): off-node martingale exactness at G=16 & 1e-14 reciprocal involution symmetry', () => {
    // 5a. Log-martingale (kappaP=0, muA=0 => u = ln(P/S)/ln(T/S)) AND price-martingale (muA=-0.5*sigma_bar^2 => u = (P-S)/(T-S))
    // hold to < 1e-14 EVEN on a coarse G=16 grid at an off-node spotPrice = 97.31!
    const sigmaAnnual = 0.65
    const barsPerYear = 365
    const sigmaBarSq = (sigmaAnnual * sigmaAnnual) / barsPerYear
    const logMart = solveOuBarrierPassage({
      spotPrice: 97.31,
      anchorPrice: 100,
      stopPrice: 81.5,
      targetPrice: 123.4,
      side: 'buy',
      kappaP: 0,
      muA: 0,
      sigmaAnnual,
      barsPerYear,
      gridSize: 16,
    })
    const priceMart = solveOuBarrierPassage({
      spotPrice: 97.31,
      anchorPrice: 100,
      stopPrice: 81.5,
      targetPrice: 123.4,
      side: 'buy',
      kappaP: 0,
      muA: -0.5 * sigmaBarSq,
      sigmaAnnual,
      barsPerYear,
      gridSize: 16,
    })
    expect(logMart.uTargetProb).toBeCloseTo(Math.log(97.31 / 81.5) / Math.log(123.4 / 81.5), 14)
    expect(priceMart.uTargetProb).toBeCloseTo((97.31 - 81.5) / (123.4 - 81.5), 14)

    // 5b. Reciprocal involution J(P) = P0^2 / P matches uTargetProb and expectedBars to < 1e-13
    const p0 = 100
    const buyOu = solveOuBarrierPassage({
      spotPrice: 96.4,
      anchorPrice: 104.2,
      stopPrice: 89.0,
      targetPrice: 111.5,
      side: 'buy',
      kappaP: 0.11,
      muA: 0.0008,
      sigmaAnnual: 0.48,
      barsPerYear: 35040,
      gridSize: 120,
    })
    const sellOu = solveOuBarrierPassage({
      spotPrice: (p0 * p0) / 96.4,
      anchorPrice: (p0 * p0) / 104.2,
      stopPrice: (p0 * p0) / 89.0,
      targetPrice: (p0 * p0) / 111.5,
      side: 'sell',
      kappaP: 0.11,
      muA: -0.0008,
      sigmaAnnual: 0.48,
      barsPerYear: 35040,
      gridSize: 120,
    })
    expect(Math.abs(buyOu.uTargetProb - sellOu.uTargetProb)).toBeLessThan(1e-13)
    expect(Math.abs(buyOu.expectedBars - sellOu.expectedBars) / buyOu.expectedBars).toBeLessThan(1e-13)
  })

  it('Proof 6 & 7 (Strong Markov Scale Identity, Conic KKT & Law of Total Covariance Mixture Woodbury)', () => {
    // 6a. Exact constant-drift Strong Markov scale identity holds to < 1e-13, and variable-drift OU holds to O(dy^2) < 1e-6
    const optConstDrift = optimizeConditionalLadderWeights({
      side: 'buy',
      spotPrice: 100,
      rungs: [{ price: 99 }, { price: 97 }, { price: 95 }],
      targetPrice: 108,
      stopPrice: 91,
      anchorPrice: 105,
      kappaP: 0,
      muA: 0.002,
      sigmaAnnual: 0.4,
      barsPerYear: 365,
      fundingRate: 0,
      feeRate: 0.0005,
    })
    const [c1, c2, c3] = optConstDrift.rungMetrics
    expect(c1.fillProb - c3.fillProb + c3.fillProb * c3.conditionalWinProb).toBeCloseTo(
      c1.fillProb * c1.conditionalWinProb,
      13,
    )
    expect(c2.fillProb - c3.fillProb + c3.fillProb * c3.conditionalWinProb).toBeCloseTo(
      c2.fillProb * c2.conditionalWinProb,
      13,
    )
    expect(optConstDrift.kktResidual).toBeLessThan(1e-13)

    const opt = optimizeConditionalLadderWeights({
      side: 'buy',
      spotPrice: 100,
      rungs: [{ price: 99 }, { price: 97 }, { price: 95 }],
      targetPrice: 108,
      stopPrice: 91,
      anchorPrice: 105,
      kappaP: 0.08,
      muA: 0.0005,
      sigmaAnnual: 0.4,
      barsPerYear: 365,
      fundingRate: 0,
      feeRate: 0.0005,
    })
    const [m1, m2, m3] = opt.rungMetrics
    expect(m1.fillProb - m3.fillProb + m3.fillProb * m3.conditionalWinProb).toBeCloseTo(
      m1.fillProb * m1.conditionalWinProb,
      5,
    )
    expect(m2.fillProb - m3.fillProb + m3.fillProb * m3.conditionalWinProb).toBeCloseTo(
      m2.fillProb * m2.conditionalWinProb,
      5,
    )
    expect(opt.kktResidual).toBeLessThan(1e-13)

    // 7. Law of Total Covariance fTailExactMixtureVar = E[r_m^2 | C] - alpha * E[r_m | C]^2
    // and Sherman-Morrison precision compression of crash-resonant clone vs crash hedge
    const mkt = Array.from({ length: 60 }, (_, t) => (t % 12 === 0 ? -0.04 : 0.008 * Math.sin(t * 1.7)))
    const panel = [
      { symbol: 'MKT', returns: mkt.map((r, t) => r + 0.003 * Math.cos(t)) },
      {
        symbol: 'CLONE',
        returns: mkt.map((r, t) => (r < -0.02 ? 1.8 * r + 0.004 * Math.sin(t) : 0.006 * Math.sin(t * 2.3))),
      },
      {
        symbol: 'HEDGE',
        returns: mkt.map((r, t) => (r < -0.02 ? -0.5 * r + 0.004 * Math.cos(t) : 0.006 * Math.cos(t * 3.1))),
      },
    ]
    const lowAlpha = solveTailAwareWoodburyPrecision({
      returnsMatrix: panel,
      marketReturns: mkt,
      sigmaYzMarket: 0.015,
      tailWeight: 0.05,
    })
    const highAlpha = solveTailAwareWoodburyPrecision({
      returnsMatrix: panel,
      marketReturns: mkt,
      sigmaYzMarket: 0.015,
      tailWeight: 0.85,
    })
    const crashRets = mkt.filter((r) => r < -0.015)
    const rawM2 = crashRets.reduce((s, r) => s + r * r, 0) / crashRets.length
    const meanCrash = crashRets.reduce((s, r) => s + r, 0) / crashRets.length
    expect(highAlpha.fTailExactMixtureVar).toBeCloseTo(rawM2 - highAlpha.tailWeight * meanCrash * meanCrash, 14)

    // 7a. Pure additive Sherman-Morrison Sigma(tau) = Sigma_0 + tau * u u^T strictly decreases precision diagonal
    const smLow = solveWoodburyPrecision({ B: [[1], [1.8], [-0.5]], F: [[0.001]], D: [0.0004, 0.0004, 0.0004] })
    const smHigh = solveWoodburyPrecision({ B: [[1], [1.8], [-0.5]], F: [[0.01]], D: [0.0004, 0.0004, 0.0004] })
    expect(smHigh.precisionDiag[1]).toBeLessThan(smLow.precisionDiag[1])

    // 7b. Two-regime mixture strictly increases co-crash pair variance [0.5, 0.5, 0] and co-crash covariance with MKT
    expect(highAlpha.assetBreakdown[1].totalVar).toBeGreaterThan(lowAlpha.assetBreakdown[1].totalVar)
    expect(highAlpha.operator.portfolioVariance([0.5, 0.5, 0])).toBeGreaterThan(
      lowAlpha.operator.portfolioVariance([0.5, 0.5, 0]),
    )
    const lowCovMkt = lowAlpha.operator.applyCovariance([1, 0, 0])
    const highCovMkt = highAlpha.operator.applyCovariance([1, 0, 0])
    expect(highCovMkt[1]).toBeGreaterThan(lowCovMkt[1])
    expect(highCovMkt[2]).toBeLessThan(lowCovMkt[2])
  })
})
