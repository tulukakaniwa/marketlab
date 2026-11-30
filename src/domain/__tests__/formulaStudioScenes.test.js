import { describe, expect, it } from 'vitest'
import { getExponentialDeltaBands } from '../formulas/exponentialDeltaBands.js'
import { decomposeAnchoredMeanReversion } from '../formulas/orthogonalMeanReversion.js'
import {
  buildFormulaStudioPlayback,
  buildFormulaStudioState,
  computeGhostComparison,
  detectPlaybackBookmarks,
  evolveOuBarrierDensityWave,
  extractOrthogonalSlices,
  simulateForwardBallistics,
  solveBandGizmoInversion,
} from '../formula-research/formulaStudioQuery.js'

function makeMeanRevertingRows(count = 64, base = 50000) {
  const startMs = Date.UTC(2026, 2, 1, 0, 0, 0)
  return Array.from({ length: count }, (_, i) => {
    const close = base * (1 + Math.sin(i * 0.45) * 0.018 * Math.exp(-0.002 * i))
    return {
      date: new Date(startMs + i * 15 * 60_000).toISOString(),
      timestamp: startMs + i * 15 * 60_000,
      open: close * 0.999,
      high: close * 1.004,
      low: close * 0.996,
      close,
      volume: 100 + (i % 7) * 12,
    }
  })
}

describe('formulaStudioScenes tactical ballistics, inverse gizmo closure & OU conservation', () => {
  it('matches online Chan orthogonal mean-reversion decomposition exactly to batch decomposeAnchoredMeanReversion', () => {
    const rows = makeMeanRevertingRows(64)
    const pb = buildFormulaStudioPlayback({ rows, tradingDaysPerYear: 35040 })
    const last = pb.frames.at(-1)
    const batch = decomposeAnchoredMeanReversion({
      priceSeries: rows.map((r) => r.close),
      anchorSeries: pb.frames.map((f) => f.anchorPrice),
    })
    expect(last.orthogonalMr.valid).toBe(batch.valid)
    expect(last.orthogonalMr.regime).toBe(batch.regime)
    if (batch.kappaP !== null) {
      expect(last.orthogonalMr.kappaP).toBeCloseTo(batch.kappaP, 12)
      expect(last.orthogonalMr.kappaPAdj).toBeCloseTo(batch.kappaPAdj, 12)
      expect(last.orthogonalMr.muA).toBeCloseTo(batch.muA, 12)
      expect(last.orthogonalMr.rSquaredP).toBeCloseTo(batch.rSquaredP, 12)
    }
  })

  it('conserves probability mass survival + targetWallFlux + stopWallFlux === 1 across OU density wave evolution', () => {
    for (const [side, stopPrice, targetPrice] of [
      ['buy', 95, 106],
      ['sell', 105, 94],
    ]) {
      const wave = evolveOuBarrierDensityWave({
        spotPrice: 100,
        anchorPrice: 100,
        stopPrice,
        targetPrice,
        side,
        kappaP: 0.08,
        muA: 0,
        sigmaAnnual: 0.65,
        barsPerYear: 35040,
        horizonBars: 24,
        tSteps: 20,
        gridSize: 40,
      })
      expect(wave.valid).toBe(true)
      expect(wave.steps.length).toBe(20)
      for (const st of wave.steps) {
        expect(st.survivalMass).toBeGreaterThanOrEqual(0)
        expect(st.targetWallFlux).toBeGreaterThanOrEqual(0)
        expect(st.stopWallFlux).toBeGreaterThanOrEqual(0)
        expect(st.conservationSum).toBeCloseTo(1, 12)
      }
      expect(wave.steps.at(-1).targetWallFlux).toBeGreaterThan(0)
      expect(wave.steps.at(-1).stopWallFlux).toBeGreaterThan(0)
    }
  })

  it('closes f(f^{-1}(P_high)) === P_high when dragging 3D band gizmo and preserves buy/sell ballistic symmetry', () => {
    const baseBand = getExponentialDeltaBands({
      entryPrice: 100,
      horizonBars: 16,
      iv: 0.6,
      deltaSlope: 0.5,
      barsPerYear: 35040,
      feeRate: 0.0005,
    })
    const draggedHigh = baseBand.long.high * 1.035
    const inv = solveBandGizmoInversion({
      handleId: 'band-high',
      draggedPrice: draggedHigh,
      anchorPrice: 100,
      currentBandLow: baseBand.long.low,
      currentBandHigh: baseBand.long.high,
      horizonBars: 16,
      annualBars: 35040,
      baseIv: 0.6,
      feeRate: 0.0005,
    })
    expect(inv).not.toBeNull()
    const reconstructed = getExponentialDeltaBands({
      entryPrice: 100,
      horizonBars: 16,
      iv: inv.impliedVol,
      deltaSlope: inv.impliedDeltaSlope,
      barsPerYear: 35040,
      feeRate: 0.0005,
    })
    expect(reconstructed.long.high).toBeCloseTo(draggedHigh, 8)
    expect(reconstructed.long.low).toBeCloseTo(baseBand.long.low, 8)

    // Reciprocal log-OU symmetry P -> P0^2 / P under mu_A -> -mu_A (here 0 -> 0)
    const sigmaAnn = 0.8
    const buyBal = simulateForwardBallistics({
      spotPrice: 100,
      anchorPrice: 100,
      stopPrice: 96,
      targetPrice: 10000 / 95,
      side: 'buy',
      kappaP: 0.06,
      muA: 0,
      sigmaAnnual: sigmaAnn,
      barsPerYear: 35040,
      horizonBars: 18,
    })
    const sellBal = simulateForwardBallistics({
      spotPrice: 100,
      anchorPrice: 100,
      stopPrice: 10000 / 96,
      targetPrice: 95,
      side: 'sell',
      kappaP: 0.06,
      muA: 0,
      sigmaAnnual: sigmaAnn,
      barsPerYear: 35040,
      horizonBars: 18,
    })
    expect(buyBal.ouTargetProb).toBeCloseTo(sellBal.ouTargetProb, 12)
    expect(buyBal.sampleTargetHitRate).toBeCloseTo(sellBal.sampleTargetHitRate, 12)
    expect(buyBal.sampleStopHitRate).toBeCloseTo(sellBal.sampleStopHitRate, 12)
  })

  it('extracts EV=0 breakeven contours, orthogonal slices, ghost comparison deltas, and replay bookmarks', () => {
    const rows = makeMeanRevertingRows(64)
    const base = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 60,
      sceneId: 'tactical-ballistics',
      surfacePolarity: 1,
    })
    const shocked = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 60,
      sceneId: 'tactical-ballistics',
      surfacePolarity: 1,
      ivDelta: 0.45,
      stressJumpSigma: 2.5,
    })
    expect(base.surface3d.breakevenContour.length).toBeGreaterThan(0)

    const slices = extractOrthogonalSlices(base.surface3d, { hIndex: 8, pIndex: 16 })
    expect(slices.priceSlice.length).toBe(33)
    expect(slices.horizonSlice.length).toBe(17)
    expect(slices.zeroCrossPrices.length).toBeGreaterThanOrEqual(1)

    const selfDiff = computeGhostComparison(base.surface3d, base.surface3d)
    expect(selfDiff.deltaWinProb).toBeCloseTo(0, 12)
    expect(selfDiff.deltaExpectedNetBps).toBeCloseTo(0, 12)

    const shockDiff = computeGhostComparison(shocked.surface3d, base.surface3d)
    expect(shockDiff.deltaBandWidthPct).toBeGreaterThan(0)
    expect(shockDiff.deltaExpectedNetBps).not.toBe(0)

    const bookmarks = detectPlaybackBookmarks(base.playbackFrames)
    expect(bookmarks.length).toBeGreaterThanOrEqual(2)
    expect(bookmarks.at(-1).kind).toBe('latest')
  })
})
