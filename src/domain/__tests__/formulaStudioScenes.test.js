import { describe, expect, it } from 'vitest'
import { decomposeAnchoredMeanReversion } from '../formulas/orthogonalMeanReversion.js'
import { evolveOuBarrierDensityWave } from '../formula-research/formulaStudioOuWaveScene.js'
import { buildFormulaStudioPlayback, buildFormulaStudioState } from '../formula-research/formulaStudioQuery.js'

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

describe('formulaStudioScenes v2 mathematical accuracy', () => {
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

  it('detects Pade blowup cells vs smooth exponential corridor in v1-vs-v2-fork scene', () => {
    const rows = makeMeanRevertingRows(64)
    const forkPos = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 60,
      sceneId: 'v1-vs-v2-fork',
      surfacePolarity: 1,
      ivDelta: 3.5,
      horizonDelta: 120,
    })
    const forkNeg = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 60,
      sceneId: 'v1-vs-v2-fork',
      surfacePolarity: -1,
      ivDelta: 3.5,
      horizonDelta: 120,
    })
    const diag = forkPos.surface3d.forkDiagnostics
    expect(diag.padeBlowupCells).toBeGreaterThan(0)
    expect(diag.v1StaticWeights).toEqual([0.25, 0.35, 0.4])
    expect(forkPos.surface3d.waveClamped).toBe(false)
    expect(forkPos.surface3d.grid).not.toEqual(forkNeg.surface3d.grid)
  })
})
