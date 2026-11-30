import * as THREE from 'three'
import { buildDraggableWallGizmo, buildWorldAxesGroup } from './webglAxesAndLabels.js'
import { buildMakerBafflesGroup, buildOhlcvBarsTrail } from './webglSceneBallistics.js'
import { buildSurfaceMeshes, buildTacticalOverlaysGroup, mapPriceToWorldX } from './webglSurfaceMeshBuilder.js'
import { TACTICAL_PALETTE } from './webglTacticalPalette.js'

function cellHeight(cell, surfaceMode, polarity) {
  let base
  if (surfaceMode === 'curvature') {
    base = Number.isFinite(cell.curvature) ? cell.curvature * cell.price * cell.price : 0
  } else if (polarity < 0) {
    base = Number.isFinite(cell.polarityScore) ? cell.polarityScore : (cell.exactBregmanLoss ?? 0)
  } else {
    base = Number.isFinite(cell.value) ? cell.value : cell.price
  }
  return polarity < 0 && surfaceMode === 'curvature' ? -base : base
}

export function buildSpacetimeScene({
  surface3d,
  playbackFrames = [],
  activeBarIndex = 0,
  surfaceMode = 'value',
  surfacePolarity = 1,
  pinnedCoords = null,
  ghostSurface = null,
}) {
  const group = new THREE.Group()
  group.name = 'scene-spacetime-surface'
  const grid = surface3d?.grid
  if (!Array.isArray(grid) || !grid.length || !grid[0]?.length) {
    return { group, surfaceMesh: null, barsMesh: null, gizmoMeshes: [] }
  }

  const rawHeights = grid.map((row) => row.map((c) => cellHeight(c, surfaceMode, surfacePolarity)))
  const built = buildSurfaceMeshes({
    grid,
    rawHeights,
    surfaceMode,
    surfacePolarity,
    sceneId: 'spacetime-surface',
    wireframe: true,
    opacity: 0.92,
  })
  group.add(built.mesh)
  if (built.wireMesh) group.add(built.wireMesh)

  const hAxis = surface3d.horizonAxis ?? []
  group.add(
    buildWorldAxesGroup({
      xTitle: surfaceMode === 'sqrt-linear' ? '√P 等曲率坐标' : 'P (标的价格)',
      yTitle: surfacePolarity < 0 ? '突破凸性收益' : surfaceMode === 'curvature' ? "V''(P) 曲率井" : 'V(P) 区间净值',
      zTitle: 'H_bars (持仓视野)',
      minPrice: built.minP,
      maxPrice: built.maxP,
      minH: hAxis[0],
      maxH: hAxis.at(-1),
    }),
  )

  group.add(buildTacticalOverlaysGroup({ surface3d, built, pinnedCoords, ghostSurface }))
  group.add(buildMakerBafflesGroup(surface3d.sqrtLinearization?.rungs ?? [], built))

  const gizmoMeshes = []
  const fmt = (p) => (p >= 1000 ? p.toFixed(0) : p >= 10 ? p.toFixed(2) : p.toFixed(4))
  const low = surface3d.deltaBand?.long?.low
  const high = surface3d.deltaBand?.long?.high
  for (const [handleId, price, color, label] of [
    ['band-low', low, TACTICAL_PALETTE.gizmoBand, '下轨 P_low'],
    ['band-high', high, TACTICAL_PALETTE.gizmoBand, '上轨 P_high'],
  ]) {
    if (!(price > 0)) continue
    const x = mapPriceToWorldX(price, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
    const gizmo = buildDraggableWallGizmo({
      handleId,
      price,
      xWorld: x,
      colorHex: color,
      labelText: `${label} ${fmt(price)}`,
      minP: built.minP,
      maxP: built.maxP,
      minSqrt: built.minSqrt,
      maxSqrt: built.maxSqrt,
      useSqrt: built.useSqrt,
      wallHeight: 1.55,
      wallOpacity: 0.14,
    })
    group.add(gizmo.group)
    gizmoMeshes.push(...gizmo.pickMeshes)
  }

  const trail = buildOhlcvBarsTrail(playbackFrames, activeBarIndex, built)
  if (trail.group) group.add(trail.group)

  return { group, surfaceMesh: built.mesh, barsMesh: trail.barsMesh, gizmoMeshes }
}
