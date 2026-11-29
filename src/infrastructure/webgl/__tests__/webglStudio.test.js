import { describe, expect, it } from 'vitest'
import { buildFormulaStudioState } from '../../../domain/formula-research/formulaStudioQuery.js'
import { disposeObjectTree } from '../webglAxesAndLabels.js'
import { createStudioWebGLEngine } from '../webglEngine.js'
import { buildOuBarrierWaveScene, buildV1VsV2ForkScene } from '../webglSceneForkAndWave.js'
import { buildSpacetimeScene } from '../webglSceneSpacetime.js'

function makeRows(count = 48) {
  const startMs = Date.UTC(2026, 2, 1, 0, 0, 0)
  return Array.from({ length: count }, (_, i) => {
    const close = 60000 * (1 + Math.sin(i * 0.25) * 0.015)
    return {
      date: new Date(startMs + i * 15 * 60_000).toISOString(),
      timestamp: startMs + i * 15 * 60_000,
      open: close * 0.999,
      high: close * 1.003,
      low: close * 0.996,
      close,
      volume: 150 + i * 3,
    }
  })
}

describe('WebGL Three.js Studio Infrastructure', () => {
  it('falls back gracefully in jsdom without WebGL2 and safely disposes', () => {
    const canvas = document.createElement('canvas')
    const engine = createStudioWebGLEngine({ canvas })
    expect(engine.supported).toBe(false)
    expect(() => engine.updateScene({})).not.toThrow()
    expect(() => engine.setProjection('orthographic')).not.toThrow()
    expect(() => engine.applyPreset('top')).not.toThrow()
    expect(() => engine.dispose()).not.toThrow()
  })

  it('builds Three.js BufferGeometry & InstancedMesh for all 3 scenes with polarity inversion and clean disposal', () => {
    const rows = makeRows(48)
    const s1Pos = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 45,
      sceneId: 'spacetime-surface',
      surfacePolarity: 1,
    })
    const s1Neg = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 45,
      sceneId: 'spacetime-surface',
      surfacePolarity: -1,
    })
    const s2 = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 45,
      sceneId: 'v1-vs-v2-fork',
      surfacePolarity: 1,
    })
    const s3 = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 45,
      sceneId: 'ou-barrier-wave',
      surfacePolarity: 1,
    })

    const built1Pos = buildSpacetimeScene({
      surface3d: s1Pos.surface3d,
      playbackFrames: s1Pos.playbackFrames,
      activeBarIndex: 45,
      surfacePolarity: 1,
    })
    const built1Neg = buildSpacetimeScene({
      surface3d: s1Neg.surface3d,
      playbackFrames: s1Neg.playbackFrames,
      activeBarIndex: 45,
      surfacePolarity: -1,
    })
    expect(built1Pos.surfaceMesh).toBeTruthy()
    expect(built1Pos.surfaceMesh.geometry.boundingSphere).toBeTruthy()
    expect(built1Pos.barsMesh.isInstancedMesh).toBe(true)
    expect(built1Pos.barsMesh.boundingSphere).toBeTruthy()

    const posArr = built1Pos.surfaceMesh.geometry.getAttribute('position').array
    const negArr = built1Neg.surfaceMesh.geometry.getAttribute('position').array
    expect(Array.from(posArr)).not.toEqual(Array.from(negArr))

    const built2 = buildV1VsV2ForkScene({ surface3d: s2.surface3d, surfacePolarity: 1 })
    expect(built2.surfaceMesh.geometry.getAttribute('uv')).toBeTruthy()

    const built3 = buildOuBarrierWaveScene({ surface3d: s3.surface3d, surfacePolarity: 1 })
    expect(built3.surfaceMesh.geometry.getAttribute('normal')).toBeTruthy()

    expect(() => {
      disposeObjectTree(built1Pos.group)
      disposeObjectTree(built1Neg.group)
      disposeObjectTree(built2.group)
      disposeObjectTree(built3.group)
    }).not.toThrow()
  })
})
