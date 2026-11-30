import { describe, expect, it } from 'vitest'
import { buildFormulaStudioState } from '../../../domain/formula-research/formulaStudioQuery.js'
import { disposeObjectTree } from '../webglAxesAndLabels.js'
import { createStudioWebGLEngine } from '../webglEngine.js'
import { buildBallisticsScene } from '../webglSceneBallistics.js'
import { buildOuBarrierWaveScene } from '../webglSceneOuWave.js'
import { buildSpacetimeScene } from '../webglSceneSpacetime.js'
import { mapPriceToWorldX, mapWorldXToPrice } from '../webglSurfaceMeshBuilder.js'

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

describe('WebGL Three.js Tactical Sandbox Infrastructure', () => {
  it('falls back gracefully in jsdom without WebGL2 and preserves world<->price bijection', () => {
    const canvas = document.createElement('canvas')
    const engine = createStudioWebGLEngine({ canvas })
    expect(engine.supported).toBe(false)
    expect(() => engine.updateScene({})).not.toThrow()
    expect(() => engine.setProjection('orthographic')).not.toThrow()
    expect(() => engine.applyPreset('top')).not.toThrow()
    expect(() => engine.dispose()).not.toThrow()

    for (const useSqrt of [false, true]) {
      const x = mapPriceToWorldX(61234.56, 55000, 65000, Math.sqrt(55000), Math.sqrt(65000), useSqrt)
      const roundtrip = mapWorldXToPrice(x, 55000, 65000, Math.sqrt(55000), Math.sqrt(65000), useSqrt)
      expect(roundtrip).toBeCloseTo(61234.56, 8)
    }
  })

  it('builds Three.js BufferGeometry, draggable gizmos, slicing planes, ghost wireframe & clean disposal across all 3 tactical scenes', () => {
    const rows = makeRows(48)
    const sBal = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 45,
      sceneId: 'tactical-ballistics',
      surfacePolarity: 1,
    })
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
    const sOu = buildFormulaStudioState({
      rows,
      tradingDaysPerYear: 35040,
      cursor: 45,
      sceneId: 'ou-barrier-wave',
      surfacePolarity: 1,
    })

    const builtBal = buildBallisticsScene({
      surface3d: sBal.surface3d,
      playbackFrames: sBal.playbackFrames,
      activeBarIndex: 45,
      pinnedCoords: { hIndex: 6, pIndex: 12 },
      ghostSurface: sBal.surface3d,
    })
    expect(builtBal.surfaceMesh).toBeTruthy()
    expect(builtBal.barsMesh.isInstancedMesh).toBe(true)
    expect(builtBal.gizmoMeshes.length).toBeGreaterThanOrEqual(4)
    expect(builtBal.gizmoMeshes.some((m) => m.userData?.handleId === 'stop')).toBe(true)
    expect(builtBal.gizmoMeshes.some((m) => m.userData?.handleId === 'target')).toBe(true)
    expect(builtBal.group.getObjectByName('ghost-reference-wireframe')).toBeTruthy()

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
    expect(built1Pos.surfaceMesh.geometry.boundingSphere).toBeTruthy()
    expect(built1Pos.gizmoMeshes.length).toBeGreaterThanOrEqual(2)
    const posArr = built1Pos.surfaceMesh.geometry.getAttribute('position').array
    const negArr = built1Neg.surfaceMesh.geometry.getAttribute('position').array
    expect(Array.from(posArr)).not.toEqual(Array.from(negArr))

    const builtOu = buildOuBarrierWaveScene({ surface3d: sOu.surface3d, surfacePolarity: 1 })
    expect(builtOu.surfaceMesh.geometry.getAttribute('normal')).toBeTruthy()
    expect(builtOu.gizmoMeshes.length).toBeGreaterThanOrEqual(2)

    expect(() => {
      disposeObjectTree(builtBal.group)
      disposeObjectTree(built1Pos.group)
      disposeObjectTree(built1Neg.group)
      disposeObjectTree(builtOu.group)
    }).not.toThrow()
  })
})
