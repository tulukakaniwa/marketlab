import * as THREE from 'three'
import { buildDraggableWallGizmo, buildWorldAxesGroup } from './webglAxesAndLabels.js'
import { buildSurfaceMeshes, buildTacticalOverlaysGroup, mapPriceToWorldX } from './webglSurfaceMeshBuilder.js'
import { TACTICAL_PALETTE } from './webglTacticalPalette.js'

export function buildOuBarrierWaveScene({
  surface3d,
  surfaceMode = 'value',
  surfacePolarity = 1,
  pinnedCoords = null,
  ghostSurface = null,
}) {
  const group = new THREE.Group()
  group.name = 'scene-ou-barrier-wave'
  const grid = surface3d?.grid
  if (!Array.isArray(grid) || !grid.length || !grid[0]?.length) {
    return { group, surfaceMesh: null, barsMesh: null, gizmoMeshes: [] }
  }

  const rawHeights = grid.map((row) =>
    row.map((c) => (surfacePolarity < 0 ? -(c.normDensity ?? 0) : (c.normDensity ?? 0))),
  )
  const built = buildSurfaceMeshes({
    grid,
    rawHeights,
    surfaceMode,
    surfacePolarity,
    sceneId: 'ou-barrier-wave',
    wireframe: true,
    opacity: 0.92,
  })
  group.add(built.mesh)
  if (built.wireMesh) group.add(built.wireMesh)

  const wall = surface3d.wallTelemetry ?? {}
  const hAxis = surface3d.horizonAxis ?? []
  group.add(
    buildWorldAxesGroup({
      xTitle: 'P ∈ [止损壁, 止盈壁]',
      yTitle: surfacePolarity < 0 ? '-p(P, t) 破壁风险' : 'p(P, t) 存活概率密度',
      zTitle: 't (演化步数)',
      minPrice: built.minP,
      maxPrice: built.maxP,
      minH: hAxis[0],
      maxH: hAxis.at(-1),
    }),
  )

  group.add(buildTacticalOverlaysGroup({ surface3d, built, pinnedCoords, ghostSurface }))

  const gizmoMeshes = []
  const targetProb = Math.max(0.05, Math.min(1, wall.uTargetProb ?? 0.5))
  const stopProb = Math.max(0.05, Math.min(1, wall.stopProb ?? 0.5))
  for (const [handleId, price, color, heightScale, title] of [
    [
      'target',
      wall.targetWallPrice,
      TACTICAL_PALETTE.gizmoTarget,
      targetProb,
      `止盈壁 u=${(targetProb * 100).toFixed(1)}%`,
    ],
    ['stop', wall.stopWallPrice, TACTICAL_PALETTE.gizmoStop, stopProb, `止损壁 1-u=${(stopProb * 100).toFixed(1)}%`],
  ]) {
    if (!(price > 0)) continue
    const x = mapPriceToWorldX(price, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
    const gizmo = buildDraggableWallGizmo({
      handleId,
      price,
      xWorld: x,
      colorHex: color,
      labelText: title,
      minP: built.minP,
      maxP: built.maxP,
      minSqrt: built.minSqrt,
      maxSqrt: built.maxSqrt,
      useSqrt: built.useSqrt,
      wallHeight: 0.75 + heightScale * 1.15,
      wallOpacity: 0.22,
    })
    group.add(gizmo.group)
    gizmoMeshes.push(...gizmo.pickMeshes)
  }

  return { group, surfaceMesh: built.mesh, barsMesh: null, gizmoMeshes }
}
