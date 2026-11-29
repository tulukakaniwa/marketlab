import * as THREE from 'three'
import { WORLD_Y_FLOOR, WORLD_Z_HALF, buildWorldAxesGroup, createSpriteLabel } from './webglAxesAndLabels.js'
import { buildSurfaceMeshes, mapHorizonToWorldZ, mapPriceToWorldX } from './webglSurfaceMeshBuilder.js'

export function buildV1VsV2ForkScene({ surface3d, surfaceMode = 'value', surfacePolarity = 1 }) {
  const group = new THREE.Group()
  group.name = 'scene-v1-vs-v2-fork'
  const grid = surface3d?.grid
  if (!Array.isArray(grid) || !grid.length || !grid[0]?.length) return { group, surfaceMesh: null, barsMesh: null }

  const v2Heights = grid.map((row) =>
    row.map((c) => {
      const h = surfacePolarity < 0 ? (c.effectiveBleedPerBar ?? 0) : (c.value ?? c.price)
      return surfacePolarity < 0 ? -h : h
    }),
  )
  const v2Built = buildSurfaceMeshes({
    grid,
    rawHeights: v2Heights,
    surfaceMode,
    surfacePolarity,
    sceneId: 'v1-vs-v2-fork',
    wireframe: true,
    opacity: 0.88,
  })
  group.add(v2Built.mesh)
  if (v2Built.wireMesh) group.add(v2Built.wireMesh)

  // Translucent red/magenta v1 Padé blowup & moving-anchor illusion wireframe mesh
  const hCount = grid.length
  const pCount = grid[0].length
  const pos = new Float32Array(hCount * pCount * 3)
  const indices = []
  for (let h = 0; h < hCount; h += 1) {
    const z = mapHorizonToWorldZ(h, hCount)
    for (let p = 0; p < pCount; p += 1) {
      const c = grid[h][p]
      const x = mapPriceToWorldX(c.price, v2Built.minP, v2Built.maxP, v2Built.minSqrt, v2Built.maxSqrt, v2Built.useSqrt)
      const spike = c.v1Blowup
        ? surfacePolarity < 0
          ? -1.45
          : 1.55
        : (c.effectiveBleedPerBar ?? 0.2) * (surfacePolarity < 0 ? -1 : 1)
      const y = Math.max(-1.1, Math.min(1.85, spike - 0.15))
      const idx = h * pCount + p
      pos[idx * 3] = x
      pos[idx * 3 + 1] = y
      pos[idx * 3 + 2] = z
      if (h < hCount - 1 && p < pCount - 1) {
        const a = idx
        const b = a + 1
        const cIdx = a + pCount
        const d = cIdx + 1
        indices.push(a, cIdx, b, b, cIdx, d)
      }
    }
  }
  const v1Geo = new THREE.BufferGeometry()
  v1Geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  v1Geo.setIndex(indices)
  v1Geo.computeVertexNormals()
  const v1Mat = new THREE.MeshBasicMaterial({ color: 0xf43f5e, wireframe: true, transparent: true, opacity: 0.55 })
  group.add(new THREE.Mesh(v1Geo, v1Mat))

  const diag = surface3d.forkDiagnostics ?? {}
  const hAxis = surface3d.horizonAxis ?? []
  group.add(
    buildWorldAxesGroup({
      xTitle: 'P (v1 Padé 奇点 vs v2 e^{4ω}z)',
      yTitle: surfacePolarity < 0 ? 'v1 误差/爆炸惩罚' : 'v2 真理 vs v1 幻觉',
      zTitle: 'H_bars (跨尺度)',
      minPrice: v2Built.minP,
      maxPrice: v2Built.maxP,
      minH: hAxis[0],
      maxH: hAxis.at(-1),
    }),
  )

  const sp = createSpriteLabel(
    `Padé爆炸格: ${diag.padeBlowupCells ?? 0}/${diag.totalCells ?? 0} · 归零梯队: ${diag.zeroedRungCount ?? 0}`,
    { color: '#fda4af', scale: 0.4 },
  )
  if (sp) {
    sp.position.set(0, 1.75, -WORLD_Z_HALF)
    group.add(sp)
  }

  return { group, surfaceMesh: v2Built.mesh, barsMesh: null }
}

export function buildOuBarrierWaveScene({ surface3d, surfaceMode = 'value', surfacePolarity = 1 }) {
  const group = new THREE.Group()
  group.name = 'scene-ou-barrier-wave'
  const grid = surface3d?.grid
  if (!Array.isArray(grid) || !grid.length || !grid[0]?.length) return { group, surfaceMesh: null, barsMesh: null }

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
      xTitle: 'P ∈ [Stop, Target]',
      yTitle: surfacePolarity < 0 ? '-p(P, t) 破壁风险井' : 'p(P, t) 概率波密度',
      zTitle: 't (演化步长)',
      minPrice: built.minP,
      maxPrice: built.maxP,
      minH: hAxis[0],
      maxH: hAxis.at(-1),
    }),
  )

  // Glowing Green Target Wall & Red Stop Wall
  const targetProb = Math.max(0.05, Math.min(1, wall.uTargetProb ?? 0.5))
  const stopProb = Math.max(0.05, Math.min(1, wall.stopProb ?? 0.5))
  for (const [price, color, heightScale, title] of [
    [wall.targetWallPrice, 0x10b981, targetProb, `Target Wall u=${(targetProb * 100).toFixed(1)}%`],
    [wall.stopWallPrice, 0xf43f5e, stopProb, `Stop Wall 1-u=${(stopProb * 100).toFixed(1)}%`],
  ]) {
    if (!(price > 0)) continue
    const x = mapPriceToWorldX(price, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
    const wallH = 0.65 + heightScale * 1.45
    const wallGeo = new THREE.BoxGeometry(0.1, wallH, WORLD_Z_HALF * 2)
    const wallMat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.45,
      transparent: true,
      opacity: 0.52,
    })
    const wallMesh = new THREE.Mesh(wallGeo, wallMat)
    wallMesh.position.set(x, WORLD_Y_FLOOR + wallH * 0.5, 0)
    group.add(wallMesh)
    const lbl = createSpriteLabel(title, { color: '#f8fafc', scale: 0.36 })
    if (lbl) {
      lbl.position.set(x, WORLD_Y_FLOOR + wallH + 0.25, -WORLD_Z_HALF)
      group.add(lbl)
    }
  }

  return { group, surfaceMesh: built.mesh, barsMesh: null }
}
