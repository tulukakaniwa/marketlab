import * as THREE from 'three'
import { WORLD_Y_FLOOR, WORLD_Z_HALF, buildWorldAxesGroup, createSpriteLabel } from './webglAxesAndLabels.js'
import { buildSurfaceMeshes, mapPriceToWorldX } from './webglSurfaceMeshBuilder.js'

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
}) {
  const group = new THREE.Group()
  group.name = 'scene-spacetime-surface'
  const grid = surface3d?.grid
  if (!Array.isArray(grid) || !grid.length || !grid[0]?.length) return { group, surfaceMesh: null, barsMesh: null }

  const rawHeights = grid.map((row) => row.map((c) => cellHeight(c, surfaceMode, surfacePolarity)))
  const built = buildSurfaceMeshes({
    grid,
    rawHeights,
    surfaceMode,
    surfacePolarity,
    sceneId: 'spacetime-surface',
    wireframe: true,
    opacity: 0.9,
  })
  group.add(built.mesh)
  if (built.wireMesh) group.add(built.wireMesh)

  const hAxis = surface3d.horizonAxis ?? []
  const axes = buildWorldAxesGroup({
    xTitle: surfaceMode === 'sqrt-linear' ? '√P 等曲率坐标' : 'P (Spot Price)',
    yTitle: surfacePolarity < 0 ? 'Taker 凸性收益' : surfaceMode === 'curvature' ? "V''(P) 曲率井" : 'V(P) 组合势能',
    zTitle: 'H_bars (视野)',
    minPrice: built.minP,
    maxPrice: built.maxP,
    minH: hAxis[0],
    maxH: hAxis.at(-1),
  })
  group.add(axes)

  // Glowing GetDelta boundary cliff walls [P_low, P_high]
  const low = surface3d.deltaBand?.long?.low
  const high = surface3d.deltaBand?.long?.high
  for (const [price, color, label] of [
    [low, surfacePolarity < 0 ? 0x10b981 : 0xf43f5e, 'P_low'],
    [high, surfacePolarity < 0 ? 0x34d399 : 0xf59e0b, 'P_high'],
  ]) {
    if (!(price > 0)) continue
    const x = mapPriceToWorldX(price, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
    const wallGeo = new THREE.PlaneGeometry(WORLD_Z_HALF * 2, 1.8)
    wallGeo.rotateY(Math.PI * 0.5)
    const wallMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
    const wall = new THREE.Mesh(wallGeo, wallMat)
    wall.position.set(x, WORLD_Y_FLOOR + 0.9, 0)
    group.add(wall)
    const sp = createSpriteLabel(`${label} ${price >= 100 ? price.toFixed(0) : price.toFixed(2)}`, {
      color: '#f8fafc',
      scale: 0.34,
    })
    if (sp) {
      sp.position.set(x, WORLD_Y_FLOOR + 1.95, -WORLD_Z_HALF)
      group.add(sp)
    }
  }

  // Conditional sqrt(P) Maker ladder baffles scaled by optimal w_j*
  const rungs = surface3d.sqrtLinearization?.rungs ?? []
  for (const r of rungs) {
    if (!(r.limitPrice > 0)) continue
    const x = mapPriceToWorldX(r.limitPrice, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
    const weight = Math.max(0, Number(r.weight) || 0)
    const isBlocked = Boolean(r.blocked) || weight <= 0
    const isSell = r.side === 'sell'
    const plateColor = isBlocked ? 0x64748b : isSell ? 0xf97316 : 0x10b981
    const plateGeo = new THREE.BoxGeometry(
      0.05 + weight * 0.14,
      isBlocked ? 0.35 : 0.4 + weight * 1.1,
      WORLD_Z_HALF * 1.85,
    )
    const plateMat = new THREE.MeshStandardMaterial({
      color: plateColor,
      emissive: isBlocked ? 0x000000 : plateColor,
      emissiveIntensity: 0.18,
      transparent: true,
      opacity: isBlocked ? 0.2 : 0.45 + weight * 0.35,
      wireframe: isBlocked,
    })
    const plate = new THREE.Mesh(plateGeo, plateMat)
    plate.position.set(x, WORLD_Y_FLOOR + (isBlocked ? 0.2 : 0.3 + weight * 0.55), 0)
    group.add(plate)
  }

  // InstancedMesh OHLCV candle bodies + volume bars along time trail
  let barsMesh = null
  if (Array.isArray(playbackFrames) && playbackFrames.length > 0) {
    const end = Math.max(0, Math.min(playbackFrames.length - 1, activeBarIndex))
    const start = Math.max(0, end - 23)
    const count = end - start + 1
    const boxGeo = new THREE.BoxGeometry(0.11, 1, 0.13)
    const boxMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.15 })
    barsMesh = new THREE.InstancedMesh(boxGeo, boxMat, count)
    barsMesh.name = 'ohlcv-instanced-bars'
    barsMesh.userData = { barOffset: start }

    const volGeo = new THREE.BoxGeometry(0.09, 1, 0.09)
    const volMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 })
    const volMesh = new THREE.InstancedMesh(volGeo, volMat, count)
    let maxVol = 1
    for (let i = start; i <= end; i += 1) maxVol = Math.max(maxVol, playbackFrames[i].volume || 0)

    const dummy = new THREE.Object3D()
    const col = new THREE.Color()
    const trailPts = []
    for (let k = 0; k < count; k += 1) {
      const f = playbackFrames[start + k]
      const x = Math.max(
        -3.6,
        Math.min(
          3.6,
          mapPriceToWorldX(f.markPrice, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt),
        ),
      )
      const z = ((k / Math.max(1, count - 1)) * 2 - 1) * WORLD_Z_HALF * 0.9
      const bull = f.markPrice >= (f.open ?? f.markPrice)
      const bodyH = Math.max(0.14, Math.min(0.9, (Math.abs(f.high - f.low) / Math.max(1e-6, f.markPrice)) * 18))
      dummy.position.set(x, WORLD_Y_FLOOR + 0.18 + bodyH * 0.5, z)
      dummy.scale.set(1, bodyH, 1)
      dummy.updateMatrix()
      barsMesh.setMatrixAt(k, dummy.matrix)
      col.setHex(bull ? 0x10b981 : 0xf43f5e)
      barsMesh.setColorAt(k, col)

      const vH = 0.08 + ((f.volume || 0) / maxVol) * 0.42
      dummy.position.set(x, WORLD_Y_FLOOR + vH * 0.5, z)
      dummy.scale.set(1, vH, 1)
      dummy.updateMatrix()
      volMesh.setMatrixAt(k, dummy.matrix)
      trailPts.push(new THREE.Vector3(x, WORLD_Y_FLOOR + 0.22 + bodyH, z))
    }
    barsMesh.instanceMatrix.needsUpdate = true
    if (barsMesh.instanceColor) barsMesh.instanceColor.needsUpdate = true
    barsMesh.computeBoundingBox()
    barsMesh.computeBoundingSphere()
    volMesh.instanceMatrix.needsUpdate = true
    volMesh.computeBoundingBox()
    volMesh.computeBoundingSphere()
    group.add(barsMesh)
    group.add(volMesh)

    if (trailPts.length > 1) {
      const lineGeo = new THREE.BufferGeometry().setFromPoints(trailPts)
      group.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0x38bdf8 })))
    }
  }

  return { group, surfaceMesh: built.mesh, barsMesh }
}
