import * as THREE from 'three'
import { WORLD_X_HALF, WORLD_Y_FLOOR, WORLD_Z_HALF } from './webglAxesAndLabels.js'
import { TACTICAL_PALETTE } from './webglTacticalPalette.js'

export function mapPriceToWorldX(price, minP, maxP, minSqrt, maxSqrt, useSqrt) {
  const frac = useSqrt
    ? (Math.sqrt(Math.max(1e-12, price)) - minSqrt) / Math.max(1e-12, maxSqrt - minSqrt)
    : (price - minP) / Math.max(1e-12, maxP - minP)
  return (frac * 2 - 1) * WORLD_X_HALF
}

export function mapWorldXToPrice(xWorld, minP, maxP, minSqrt, maxSqrt, useSqrt) {
  const frac = Math.max(0, Math.min(1, (xWorld / WORLD_X_HALF + 1) * 0.5))
  if (useSqrt) {
    const sq = minSqrt + frac * (maxSqrt - minSqrt)
    return sq * sq
  }
  return minP + frac * (maxP - minP)
}

export function mapHorizonToWorldZ(hIdx, hCount) {
  const frac = hCount > 1 ? hIdx / (hCount - 1) : 0.5
  return (frac * 2 - 1) * WORLD_Z_HALF
}

function colorForCell(cell, { polarity, normHeight, sceneId }) {
  const c = new THREE.Color()
  if (sceneId === 'ou-barrier-wave') {
    if (polarity < 0)
      return c.setHex(TACTICAL_PALETTE.ouRiskLow).lerp(new THREE.Color(TACTICAL_PALETTE.ouRiskHigh), normHeight)
    return c.setHex(TACTICAL_PALETTE.ouWaveLow).lerp(new THREE.Color(TACTICAL_PALETTE.ouWaveHigh), normHeight)
  }

  if (cell.zone === 'fee-deadband') {
    return c.setHex(TACTICAL_PALETTE.zoneDeadband)
  }
  if (polarity === 0) {
    return c.setHex(TACTICAL_PALETTE.zoneNeutralLow).lerp(new THREE.Color(TACTICAL_PALETTE.zoneNeutralHigh), normHeight)
  }

  if (sceneId === 'tactical-ballistics') {
    if (cell.zone === 'stop-danger' || cell.zone === 'negative-ev') {
      return c
        .setHex(TACTICAL_PALETTE.zoneNegLow)
        .lerp(new THREE.Color(TACTICAL_PALETTE.zoneNegHigh), 1 - normHeight * 0.6)
    }
    return c.setHex(TACTICAL_PALETTE.zonePosLow).lerp(new THREE.Color(TACTICAL_PALETTE.zonePosHigh), normHeight)
  }

  // spacetime-surface: distinguish fee deadband around anchor, carry range interior, and out-of-range cliff
  const relDist = cell.bandCost > 0 ? Math.abs(cell.price - cell.bandCost) / cell.bandCost : 1
  if (relDist < Math.max(0.003, (cell.hysteresisBuffer ?? 0) * 0.25)) {
    return c.setHex(TACTICAL_PALETTE.zoneDeadband)
  }
  if (polarity < 0) {
    return cell.inRange
      ? c.setHex(TACTICAL_PALETTE.zoneNegLow).lerp(new THREE.Color(TACTICAL_PALETTE.zoneNegHigh), 0.45)
      : c
          .setHex(TACTICAL_PALETTE.zonePosLow)
          .lerp(new THREE.Color(TACTICAL_PALETTE.zonePosHigh), Math.min(1, normHeight))
  }
  return cell.inRange
    ? c.setHex(TACTICAL_PALETTE.zonePosLow).lerp(new THREE.Color(TACTICAL_PALETTE.zonePosHigh), normHeight * 0.75)
    : c.setHex(TACTICAL_PALETTE.zoneNegLow).lerp(new THREE.Color(TACTICAL_PALETTE.zoneNegHigh), 0.55)
}

export function buildSurfaceMeshes({
  grid,
  rawHeights,
  surfaceMode,
  surfacePolarity = 1,
  sceneId = 'tactical-ballistics',
  wireframe = true,
  opacity = 0.94,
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
      const y = norm * 1.85 - 0.78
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
    roughness: 0.65,
    metalness: 0.05,
    transparent: opacity < 1,
    opacity,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'pickable-surface-mesh'
  mesh.userData = { hCount, pCount, minP, maxP, minSqrt, maxSqrt, minH, span, useSqrt }

  let wireMesh = null
  if (wireframe) {
    const wireMat = new THREE.MeshBasicMaterial({
      color: TACTICAL_PALETTE.wireOverlay,
      wireframe: true,
      transparent: true,
      opacity: 0.16,
    })
    wireMesh = new THREE.Mesh(geometry, wireMat)
    wireMesh.name = 'surface-wireframe'
  }

  return { mesh, wireMesh, rawHeights, minP, maxP, minSqrt, maxSqrt, minH, span, useSqrt }
}

/**
 * Renders EV=0 iso-contours, Click-to-Pin orthogonal slicing planes, and Ghost Car wireframe overlay.
 */
export function buildTacticalOverlaysGroup({ surface3d, built, pinnedCoords = null, ghostSurface = null } = {}) {
  const group = new THREE.Group()
  group.name = 'tactical-overlays'
  if (!surface3d || !built) return group

  const hCount = surface3d.grid.length
  const pCount = surface3d.grid[0].length
  const sampleY = (hFrac, pFrac) => {
    const hi = Math.max(0, Math.min(hCount - 1, Math.round(hFrac * (hCount - 1))))
    const pi = Math.max(0, Math.min(pCount - 1, Math.round(pFrac * (pCount - 1))))
    const norm = (built.rawHeights[hi][pi] - built.minH) / built.span
    return norm * 1.85 - 0.78
  }

  // 1. EV = 0 Breakeven Contour Ribbon
  const contour = surface3d.breakevenContour
  if (Array.isArray(contour) && contour.length > 0) {
    const pts = []
    for (const seg of contour) {
      const xA = mapPriceToWorldX(seg.a.price, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
      const zA = (seg.a.hFrac * 2 - 1) * WORLD_Z_HALF
      const yA = sampleY(seg.a.hFrac, seg.a.pFrac) + 0.03
      const xB = mapPriceToWorldX(seg.b.price, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
      const zB = (seg.b.hFrac * 2 - 1) * WORLD_Z_HALF
      const yB = sampleY(seg.b.hFrac, seg.b.pFrac) + 0.03
      pts.push(new THREE.Vector3(xA, yA, zA), new THREE.Vector3(xB, yB, zB))
    }
    const cGeo = new THREE.BufferGeometry().setFromPoints(pts)
    group.add(new THREE.LineSegments(cGeo, new THREE.LineBasicMaterial({ color: TACTICAL_PALETTE.contourBreakeven })))
  }

  // 2. Click-to-Pin Orthogonal CAD Slicing Planes (Fixed H* and Fixed P*)
  if (pinnedCoords && Number.isInteger(pinnedCoords.hIndex) && Number.isInteger(pinnedCoords.pIndex)) {
    const hi = Math.max(0, Math.min(hCount - 1, pinnedCoords.hIndex))
    const pi = Math.max(0, Math.min(pCount - 1, pinnedCoords.pIndex))
    const cell = surface3d.grid[hi][pi]
    const pinX = mapPriceToWorldX(cell.price, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
    const pinZ = mapHorizonToWorldZ(hi, hCount)
    const pinY = sampleY(hi / Math.max(1, hCount - 1), pi / Math.max(1, pCount - 1))

    const zPlaneGeo = new THREE.PlaneGeometry(WORLD_X_HALF * 2, 2.2)
    const zPlane = new THREE.Mesh(
      zPlaneGeo,
      new THREE.MeshBasicMaterial({
        color: TACTICAL_PALETTE.axisPrice,
        transparent: true,
        opacity: 0.09,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    )
    zPlane.position.set(0, WORLD_Y_FLOOR + 1.1, pinZ)
    group.add(zPlane)

    const xPlaneGeo = new THREE.PlaneGeometry(WORLD_Z_HALF * 2, 2.2)
    xPlaneGeo.rotateY(Math.PI * 0.5)
    const xPlane = new THREE.Mesh(
      xPlaneGeo,
      new THREE.MeshBasicMaterial({
        color: TACTICAL_PALETTE.axisTime,
        transparent: true,
        opacity: 0.09,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    )
    xPlane.position.set(pinX, WORLD_Y_FLOOR + 1.1, 0)
    group.add(xPlane)

    const needleGeo = new THREE.CylinderGeometry(0.025, 0.025, Math.max(0.25, pinY - WORLD_Y_FLOOR + 0.35), 10)
    const needle = new THREE.Mesh(needleGeo, new THREE.MeshBasicMaterial({ color: TACTICAL_PALETTE.pinAccent }))
    needle.position.set(pinX, (pinY + 0.35 + WORLD_Y_FLOOR) * 0.5, pinZ)
    group.add(needle)
  }

  // 3. Ghost Reference Wireframe ("Ghost Car" before-tuning baseline)
  if (ghostSurface?.grid?.length === hCount && ghostSurface.grid[0]?.length === pCount) {
    const gPos = new Float32Array(hCount * pCount * 3)
    const gIdx = []
    for (let h = 0; h < hCount; h += 1) {
      const z = mapHorizonToWorldZ(h, hCount)
      for (let p = 0; p < pCount; p += 1) {
        const gc = ghostSurface.grid[h][p]
        const x = mapPriceToWorldX(gc.price, built.minP, built.maxP, built.minSqrt, built.maxSqrt, built.useSqrt)
        const gv = gc.value ?? gc.price
        const norm = Math.max(-0.2, Math.min(1.2, (gv - built.minH) / built.span))
        const y = norm * 1.85 - 0.76
        const idx = h * pCount + p
        gPos[idx * 3] = x
        gPos[idx * 3 + 1] = y
        gPos[idx * 3 + 2] = z
        if (h < hCount - 1 && p < pCount - 1) {
          gIdx.push(idx, idx + pCount, idx + 1, idx + 1, idx + pCount, idx + pCount + 1)
        }
      }
    }
    const gGeo = new THREE.BufferGeometry()
    gGeo.setAttribute('position', new THREE.BufferAttribute(gPos, 3))
    gGeo.setIndex(gIdx)
    const gMesh = new THREE.Mesh(
      gGeo,
      new THREE.MeshBasicMaterial({
        color: TACTICAL_PALETTE.ghostWire,
        wireframe: true,
        transparent: true,
        opacity: 0.36,
      }),
    )
    gMesh.name = 'ghost-reference-wireframe'
    group.add(gMesh)
  }

  return group
}
