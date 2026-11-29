import * as THREE from 'three'
import { WORLD_X_HALF, WORLD_Z_HALF } from './webglAxesAndLabels.js'

export function mapPriceToWorldX(price, minP, maxP, minSqrt, maxSqrt, useSqrt) {
  const frac = useSqrt
    ? (Math.sqrt(Math.max(1e-12, price)) - minSqrt) / Math.max(1e-12, maxSqrt - minSqrt)
    : (price - minP) / Math.max(1e-12, maxP - minP)
  return (frac * 2 - 1) * WORLD_X_HALF
}

export function mapHorizonToWorldZ(hIdx, hCount) {
  const frac = hCount > 1 ? hIdx / (hCount - 1) : 0.5
  return (frac * 2 - 1) * WORLD_Z_HALF
}

function colorForCell(cell, { polarity, normHeight, sceneId }) {
  const c = new THREE.Color()
  if (sceneId === 'v1-vs-v2-fork') {
    if (cell.v1Blowup) {
      return polarity < 0 ? c.setHex(0xef4444) : c.setHex(0xf97316)
    }
    return polarity < 0
      ? c.setHex(0xf59e0b).lerp(new THREE.Color(0xf43f5e), normHeight)
      : c.setHex(0x0ea5e9).lerp(new THREE.Color(0x10b981), normHeight)
  }
  if (sceneId === 'ou-barrier-wave') {
    if (polarity < 0) return c.setHex(0x7c3aed).lerp(new THREE.Color(0xf43f5e), normHeight)
    if (polarity === 0) return c.setHex(0x0284c7).lerp(new THREE.Color(0xf59e0b), normHeight)
    return c.setHex(0x0f766e).lerp(new THREE.Color(0x34d399), normHeight)
  }
  // spacetime-surface
  if (polarity < 0) {
    // Taker long-gamma perspective: range interior is crimson theta bleed, wings turn emerald convex payoff!
    return cell.inRange
      ? c.setHex(0xe11d48).lerp(new THREE.Color(0xf97316), 0.35)
      : c.setHex(0x10b981).lerp(new THREE.Color(0x34d399), Math.min(1, normHeight))
  }
  if (polarity === 0) {
    // Risk-neutral auditor heatmap
    return c.setHex(0x0284c7).lerp(new THREE.Color(0xf59e0b), normHeight)
  }
  // Maker/LP default: emerald carry well inside range, rose/amber cliff outside
  return cell.inRange
    ? c.setHex(0x059669).lerp(new THREE.Color(0x34d399), normHeight * 0.7)
    : cell.zone === 'upper-cliff'
      ? c.setHex(0xd97706).lerp(new THREE.Color(0xfbbf24), normHeight * 0.5)
      : c.setHex(0xbe123c).lerp(new THREE.Color(0xf43f5e), normHeight * 0.6)
}

export function buildSurfaceMeshes({
  grid,
  rawHeights,
  surfaceMode,
  surfacePolarity = 1,
  sceneId = 'spacetime-surface',
  wireframe = true,
  opacity = 0.92,
}) {
  const hCount = grid.length
  const pCount = grid[0].length
  const minP = grid[0][0].price
  const maxP = grid[0][pCount - 1].price
  const minSqrt = grid[0][0].sqrtPrice
  const maxSqrt = grid[0][pCount - 1].sqrtPrice
  const useSqrt = surfaceMode === 'sqrt-linear'

  let minH = Infinity
  let maxH = -Infinity
  for (let h = 0; h < hCount; h += 1) {
    for (let p = 0; p < pCount; p += 1) {
      const v = rawHeights[h][p]
      if (v < minH) minH = v
      if (v > maxH) maxH = v
    }
  }
  const span = Math.max(1e-12, maxH - minH)

  const vertCount = hCount * pCount
  const positions = new Float32Array(vertCount * 3)
  const colors = new Float32Array(vertCount * 3)
  const uvs = new Float32Array(vertCount * 2)

  for (let h = 0; h < hCount; h += 1) {
    const z = mapHorizonToWorldZ(h, hCount)
    const vCoord = hCount > 1 ? h / (hCount - 1) : 0
    for (let p = 0; p < pCount; p += 1) {
      const cell = grid[h][p]
      const x = mapPriceToWorldX(cell.price, minP, maxP, minSqrt, maxSqrt, useSqrt)
      const norm = (rawHeights[h][p] - minH) / span
      const y = norm * 1.9 - 0.75
      const idx = h * pCount + p
      positions[idx * 3] = x
      positions[idx * 3 + 1] = y
      positions[idx * 3 + 2] = z
      uvs[idx * 2] = pCount > 1 ? p / (pCount - 1) : 0
      uvs[idx * 2 + 1] = vCoord

      const col = colorForCell(cell, { polarity: surfacePolarity, normHeight: norm, sceneId })
      colors[idx * 3] = col.r
      colors[idx * 3 + 1] = col.g
      colors[idx * 3 + 2] = col.b
    }
  }

  const indices = []
  for (let h = 0; h < hCount - 1; h += 1) {
    for (let p = 0; p < pCount - 1; p += 1) {
      const a = h * pCount + p
      const b = a + 1
      const c = a + pCount
      const d = c + 1
      indices.push(a, c, b, b, c, d)
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.38,
    metalness: 0.14,
    transparent: opacity < 1,
    opacity,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'pickable-surface-mesh'
  mesh.userData = { hCount, pCount, minP, maxP, minSqrt, maxSqrt, minH, span, useSqrt }

  let wireMesh = null
  if (wireframe) {
    const wireMat = new THREE.MeshBasicMaterial({
      color: surfacePolarity < 0 ? 0xfda4af : 0x94a3b8,
      wireframe: true,
      transparent: true,
      opacity: 0.16,
    })
    wireMesh = new THREE.Mesh(geometry, wireMat)
    wireMesh.name = 'surface-wireframe'
  }

  return { mesh, wireMesh, minP, maxP, minSqrt, maxSqrt, minH, span, useSqrt }
}
