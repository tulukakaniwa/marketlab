import * as THREE from 'three'
import {
  WORLD_X_HALF,
  WORLD_Y_FLOOR,
  WORLD_Z_HALF,
  buildDraggableWallGizmo,
  buildWorldAxesGroup,
  createSpriteLabel,
} from './webglAxesAndLabels.js'
import { buildSurfaceMeshes, buildTacticalOverlaysGroup, mapPriceToWorldX } from './webglSurfaceMeshBuilder.js'
import { TACTICAL_PALETTE } from './webglTacticalPalette.js'

export function buildOhlcvBarsTrail(playbackFrames, activeBarIndex, built) {
  if (!Array.isArray(playbackFrames) || playbackFrames.length === 0) return { barsMesh: null, group: null }
  const trailGroup = new THREE.Group()
  const end = Math.max(0, Math.min(playbackFrames.length - 1, activeBarIndex))
  const start = Math.max(0, end - 23)
  const count = end - start + 1
  const boxGeo = new THREE.BoxGeometry(0.11, 1, 0.12)
  const boxMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.08 })
  const barsMesh = new THREE.InstancedMesh(boxGeo, boxMat, count)
  barsMesh.name = 'ohlcv-instanced-bars'
  barsMesh.userData = { barOffset: start }

  const dummy = new THREE.Object3D()
  const col = new THREE.Color()
  const trailPts = []
  for (let k = 0; k < count; k += 1) {
    const f = playbackFrames[start + k]
    const x = Math.max(
      -WORLD_X_HALF * 0.98,
      Math.min(
        WORLD_X_HALF * 0.98,
        mapPriceToWorldX(f.markPrice, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt),
      ),
    )
    const z = -WORLD_Z_HALF - 0.14 - (1 - k / Math.max(1, count - 1)) * 0.85
    const bull = f.markPrice >= (f.open ?? f.markPrice)
    const bodyH = Math.max(0.14, Math.min(0.85, (Math.abs(f.high - f.low) / Math.max(1e-6, f.markPrice)) * 18))
    dummy.position.set(x, WORLD_Y_FLOOR + 0.12 + bodyH * 0.5, z)
    dummy.scale.set(1, bodyH, 1)
    dummy.updateMatrix()
    barsMesh.setMatrixAt(k, dummy.matrix)
    col.setHex(bull ? TACTICAL_PALETTE.candleBull : TACTICAL_PALETTE.candleBear)
    barsMesh.setColorAt(k, col)
    trailPts.push(new THREE.Vector3(x, WORLD_Y_FLOOR + 0.16 + bodyH, z))
  }
  barsMesh.instanceMatrix.needsUpdate = true
  if (barsMesh.instanceColor) barsMesh.instanceColor.needsUpdate = true
  barsMesh.computeBoundingBox()
  barsMesh.computeBoundingSphere()
  trailGroup.add(barsMesh)

  if (trailPts.length > 1) {
    const lineGeo = new THREE.BufferGeometry().setFromPoints(trailPts)
    trailGroup.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: TACTICAL_PALETTE.axisPrice })))
  }
  return { barsMesh, group: trailGroup }
}

export function buildMakerBafflesGroup(rungs, built) {
  const group = new THREE.Group()
  for (let i = 0; i < (rungs?.length ?? 0); i += 1) {
    const r = rungs[i]
    if (!(r.limitPrice > 0)) continue
    const x = mapPriceToWorldX(r.limitPrice, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
    if (Math.abs(x) > WORLD_X_HALF * 1.05) continue
    const weight = Math.max(0, Number(r.weight) || 0)
    const isBlocked = Boolean(r.blocked) || weight <= 1e-4
    const plateColor = isBlocked
      ? TACTICAL_PALETTE.frameInk
      : r.side === 'sell'
        ? TACTICAL_PALETTE.gizmoStop
        : TACTICAL_PALETTE.gizmoTarget
    const plateH = isBlocked ? 0.16 : 0.32 + weight * 1.05
    const plateGeo = new THREE.BoxGeometry(0.05 + weight * 0.12, plateH, WORLD_Z_HALF * 1.75)
    const plateMat = new THREE.MeshStandardMaterial({
      color: plateColor,
      roughness: 0.55,
      metalness: 0.06,
      transparent: true,
      opacity: isBlocked ? 0.25 : 0.45 + weight * 0.35,
      wireframe: isBlocked,
    })
    const plate = new THREE.Mesh(plateGeo, plateMat)
    plate.position.set(x, WORLD_Y_FLOOR + plateH * 0.5 + 0.04, 0)
    group.add(plate)

    const sp = createSpriteLabel(`L${i + 1} ${(weight * 100).toFixed(0)}%`, {
      color: isBlocked ? '#64748b' : '#0f172a',
      scale: 0.28,
    })
    if (sp) {
      sp.position.set(x, WORLD_Y_FLOOR + plateH + 0.22, -WORLD_Z_HALF * 0.72)
      group.add(sp)
    }
  }
  return group
}

export function buildBallisticsScene({
  surface3d,
  playbackFrames = [],
  activeBarIndex = 0,
  surfaceMode = 'value',
  surfacePolarity = 1,
  pinnedCoords = null,
  ghostSurface = null,
} = {}) {
  const group = new THREE.Group()
  group.name = 'scene-tactical-ballistics'
  const grid = surface3d?.grid
  if (!Array.isArray(grid) || !grid.length || !grid[0]?.length) {
    return { group, surfaceMesh: null, barsMesh: null, gizmoMeshes: [] }
  }

  const rawHeights = grid.map((row) =>
    row.map((c) => (surfaceMode === 'curvature' ? (c.curvature ?? 0) * c.price * c.price : (c.netEdgeBps ?? 0))),
  )
  const built = buildSurfaceMeshes({
    grid,
    rawHeights,
    surfaceMode,
    surfacePolarity,
    sceneId: 'tactical-ballistics',
    wireframe: true,
    opacity: 0.9,
  })
  group.add(built.mesh)
  if (built.wireMesh) group.add(built.wireMesh)

  const hAxis = surface3d.horizonAxis ?? []
  group.add(
    buildWorldAxesGroup({
      xTitle: surfaceMode === 'sqrt-linear' ? '√P 阶梯坐标' : 'P (现价与防线)',
      yTitle: surfaceMode === 'curvature' ? "V''(P) 曲率" : '净期望收益 (bps)',
      zTitle: 't ∈ [0, H] 前向推演',
      minPrice: built.minP,
      maxPrice: built.maxP,
      minH: 0,
      maxH: hAxis.at(-1),
    }),
  )

  group.add(buildTacticalOverlaysGroup({ surface3d, built, pinnedCoords, ghostSurface }))
  group.add(buildMakerBafflesGroup(surface3d.sqrtLinearization?.rungs ?? [], built))

  // 4 Draggable 3D Tactical Walls: Stop, Target, BandLow, BandHigh
  const gizmoMeshes = []
  const fmt = (p) => (p >= 1000 ? p.toFixed(0) : p >= 10 ? p.toFixed(2) : p.toFixed(4))
  const wallSpecs = [
    ['stop', surface3d.wallTelemetry?.stopWallPrice, TACTICAL_PALETTE.gizmoStop, '止损墙', 1.62, 0.16],
    ['target', surface3d.wallTelemetry?.targetWallPrice, TACTICAL_PALETTE.gizmoTarget, '止盈墙', 1.62, 0.16],
    ['band-low', surface3d.deltaBand?.long?.low, TACTICAL_PALETTE.gizmoBand, '下轨', 1.25, 0.1],
    ['band-high', surface3d.deltaBand?.long?.high, TACTICAL_PALETTE.gizmoBand, '上轨', 1.25, 0.1],
  ]
  for (const [handleId, price, col, tag, hWall, op] of wallSpecs) {
    if (!(price > 0)) continue
    const xW = mapPriceToWorldX(price, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
    const gizmo = buildDraggableWallGizmo({
      handleId,
      price,
      xWorld: xW,
      colorHex: col,
      labelText: `${tag} ${fmt(price)}`,
      minP: built.minP,
      maxP: built.maxP,
      minSqrt: built.minSqrt,
      maxSqrt: built.maxSqrt,
      useSqrt: built.useSqrt,
      wallHeight: hWall,
      wallOpacity: op,
    })
    group.add(gizmo.group)
    gizmoMeshes.push(...gizmo.pickMeshes)
  }

  // Forward Ballistic Quantile Arcs + Sample Jump-OU Paths
  const bal = surface3d.ballistics
  if (bal) {
    const maxTBars = Math.max(1, surface3d.effectiveHorizon || 12)
    const mapStepPoint = (pt, yLift = 0.25) => {
      const clampedP = Math.max(built.minP, Math.min(built.maxP, pt.price))
      const x = mapPriceToWorldX(clampedP, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
      const z = ((pt.tBars / maxTBars) * 2 - 1) * WORLD_Z_HALF
      const arcLift = Math.sin(Math.min(1, pt.tBars / maxTBars) * Math.PI) * 0.28
      return new THREE.Vector3(x, WORLD_Y_FLOOR + yLift + arcLift, z)
    }

    for (const q of bal.quantiles ?? []) {
      const pts = q.points.map((pt) => mapStepPoint(pt, q.id === 'q50' ? 0.42 : 0.34))
      const qGeo = new THREE.BufferGeometry().setFromPoints(pts)
      const qMat = new THREE.LineBasicMaterial({
        color: q.id === 'q50' ? TACTICAL_PALETTE.pathMedian : TACTICAL_PALETTE.pathQuantile,
        transparent: true,
        opacity: q.id === 'q50' ? 0.95 : 0.48,
      })
      group.add(new THREE.Line(qGeo, qMat))
    }

    const hitGeo = new THREE.SphereGeometry(0.065, 10, 10)
    const fillGeo = new THREE.SphereGeometry(0.045, 8, 8)
    for (const sp of bal.samplePaths ?? []) {
      const pts = sp.points.map((pt) => mapStepPoint(pt, 0.2))
      const pColor =
        sp.outcome === 'target-hit'
          ? TACTICAL_PALETTE.pathTargetHit
          : sp.outcome === 'stop-hit'
            ? TACTICAL_PALETTE.pathStopHit
            : TACTICAL_PALETTE.pathOpen
      group.add(
        new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(pts),
          new THREE.LineBasicMaterial({ color: pColor, transparent: true, opacity: 0.62 }),
        ),
      )
      if (sp.outcome === 'target-hit' || sp.outcome === 'stop-hit') {
        const endPt = pts.at(-1)
        if (endPt) {
          const m = new THREE.Mesh(hitGeo.clone(), new THREE.MeshBasicMaterial({ color: pColor }))
          m.position.copy(endPt)
          group.add(m)
        }
      }
      for (const rf of sp.rungFills ?? []) {
        const rfPt = mapStepPoint(rf, 0.22)
        const bead = new THREE.Mesh(
          fillGeo.clone(),
          new THREE.MeshBasicMaterial({ color: TACTICAL_PALETTE.rungFillBead }),
        )
        bead.position.copy(rfPt)
        group.add(bead)
      }
    }
    hitGeo.dispose()
    fillGeo.dispose()
  }

  const trail = buildOhlcvBarsTrail(playbackFrames, activeBarIndex, built)
  if (trail.group) group.add(trail.group)

  return { group, surfaceMesh: built.mesh, barsMesh: trail.barsMesh, gizmoMeshes }
}
