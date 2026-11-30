import * as THREE from 'three'
import { TACTICAL_PALETTE } from './webglTacticalPalette.js'

export const WORLD_X_HALF = 3.2
export const WORLD_Z_HALF = 2.6
export const WORLD_Y_FLOOR = -1.25

export function disposeObjectTree(root) {
  if (!root) return
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose()
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const m of mats) {
        if (m.map) m.map.dispose()
        m.dispose()
      }
    }
    if (typeof obj.dispose === 'function' && obj !== root && obj.isInstancedMesh) {
      obj.dispose()
    }
  })
}

export function createSpriteLabel(
  text,
  {
    color = TACTICAL_PALETTE.labelInk,
    bg = TACTICAL_PALETTE.labelBg,
    borderColor = TACTICAL_PALETTE.labelBorder,
    fontSize = 24,
    scale = 0.72,
  } = {},
) {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`
  ctx.font = font
  const padX = 14
  const padY = 8
  const textWidth = Math.ceil(ctx.measureText(text).width)
  canvas.width = Math.max(64, textWidth + padX * 2)
  canvas.height = fontSize + padY * 2

  ctx.font = font
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = borderColor
  ctx.lineWidth = 2
  ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2)
  ctx.fillStyle = color
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillText(text, canvas.width * 0.5, canvas.height * 0.52)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false })
  const sprite = new THREE.Sprite(material)
  const aspect = canvas.width / canvas.height
  sprite.scale.set(scale * aspect, scale, 1)
  return sprite
}

export function buildWorldAxesGroup({
  xTitle = 'P (价格)',
  yTitle = '净值 / 边际',
  zTitle = 'H (前向步数)',
  minPrice = null,
  maxPrice = null,
  minH = null,
  maxH = null,
} = {}) {
  const group = new THREE.Group()
  group.name = 'axes-and-grid'

  const grid = new THREE.GridHelper(WORLD_X_HALF * 2, 12, TACTICAL_PALETTE.gridMajor, TACTICAL_PALETTE.gridMinor)
  grid.position.set(0, WORLD_Y_FLOOR, 0)
  grid.scale.set(1, 1, WORLD_Z_HALF / WORLD_X_HALF)
  group.add(grid)

  const framePts = [
    new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR + 0.005, -WORLD_Z_HALF),
    new THREE.Vector3(WORLD_X_HALF, WORLD_Y_FLOOR + 0.005, -WORLD_Z_HALF),
    new THREE.Vector3(WORLD_X_HALF, WORLD_Y_FLOOR + 0.005, WORLD_Z_HALF),
    new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR + 0.005, WORLD_Z_HALF),
  ]
  const frameGeo = new THREE.BufferGeometry().setFromPoints(framePts)
  const frameLine = new THREE.LineLoop(
    frameGeo,
    new THREE.LineBasicMaterial({ color: TACTICAL_PALETTE.frameInk, transparent: true, opacity: 0.75 }),
  )
  group.add(frameLine)

  const origin = new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR, -WORLD_Z_HALF)
  const addAxis = (end, color) => {
    const geo = new THREE.BufferGeometry().setFromPoints([origin, end])
    group.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color })))
  }
  addAxis(new THREE.Vector3(WORLD_X_HALF + 0.35, WORLD_Y_FLOOR, -WORLD_Z_HALF), TACTICAL_PALETTE.axisPrice)
  addAxis(new THREE.Vector3(-WORLD_X_HALF, 1.85, -WORLD_Z_HALF), TACTICAL_PALETTE.axisValue)
  addAxis(new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR, WORLD_Z_HALF + 0.35), TACTICAL_PALETTE.axisTime)

  const addLabel = (txt, pos, opts) => {
    const sp = createSpriteLabel(txt, opts)
    if (sp) {
      sp.position.copy(pos)
      group.add(sp)
    }
  }

  addLabel(xTitle, new THREE.Vector3(0, WORLD_Y_FLOOR - 0.16, WORLD_Z_HALF + 0.45), { color: '#1e3a5f', scale: 0.44 })
  addLabel(yTitle, new THREE.Vector3(-WORLD_X_HALF - 0.35, 1.9, -WORLD_Z_HALF), { color: '#1f6f5b', scale: 0.42 })
  addLabel(zTitle, new THREE.Vector3(-WORLD_X_HALF - 0.5, WORLD_Y_FLOOR + 0.05, 0), { color: '#7c5826', scale: 0.42 })

  if (Number.isFinite(minPrice) && Number.isFinite(maxPrice)) {
    const fmt = (p) => (p >= 1000 ? p.toFixed(0) : p >= 10 ? p.toFixed(2) : p.toFixed(4))
    addLabel(fmt(minPrice), new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR - 0.12, WORLD_Z_HALF + 0.25), {
      scale: 0.33,
    })
    addLabel(fmt((minPrice + maxPrice) * 0.5), new THREE.Vector3(0, WORLD_Y_FLOOR - 0.12, WORLD_Z_HALF + 0.25), {
      scale: 0.33,
    })
    addLabel(fmt(maxPrice), new THREE.Vector3(WORLD_X_HALF, WORLD_Y_FLOOR - 0.12, WORLD_Z_HALF + 0.25), { scale: 0.33 })
  }
  if (Number.isFinite(minH) && Number.isFinite(maxH)) {
    addLabel(`${Math.round(minH)}b`, new THREE.Vector3(WORLD_X_HALF + 0.4, WORLD_Y_FLOOR + 0.05, -WORLD_Z_HALF), {
      scale: 0.33,
    })
    addLabel(`${Math.round(maxH)}b`, new THREE.Vector3(WORLD_X_HALF + 0.4, WORLD_Y_FLOOR + 0.05, WORLD_Z_HALF), {
      scale: 0.33,
    })
  }

  return group
}

/**
 * Builds an interactive 3D draggable wall + grip handle along the Price (X) axis.
 */
export function buildDraggableWallGizmo({
  handleId,
  price,
  xWorld,
  colorHex,
  labelText,
  minP,
  maxP,
  minSqrt,
  maxSqrt,
  useSqrt = false,
  wallHeight = 1.55,
  wallOpacity = 0.16,
} = {}) {
  const group = new THREE.Group()
  group.name = `gizmo-${handleId}`
  const clampedX = Math.max(-WORLD_X_HALF * 1.05, Math.min(WORLD_X_HALF * 1.05, xWorld))

  const wallGeo = new THREE.PlaneGeometry(WORLD_Z_HALF * 2, wallHeight)
  wallGeo.rotateY(Math.PI * 0.5)
  const wallMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: wallOpacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  })
  const wall = new THREE.Mesh(wallGeo, wallMat)
  wall.position.set(clampedX, WORLD_Y_FLOOR + wallHeight * 0.5, 0)
  group.add(wall)

  // Crisp floor rail line
  const railGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(clampedX, WORLD_Y_FLOOR + 0.015, -WORLD_Z_HALF),
    new THREE.Vector3(clampedX, WORLD_Y_FLOOR + 0.015, WORLD_Z_HALF),
  ])
  group.add(new THREE.Line(railGeo, new THREE.LineBasicMaterial({ color: colorHex })))

  // Pickable physical grip post + cap at front edge (+WORLD_Z_HALF) for easy mouse dragging
  const postGeo = new THREE.BoxGeometry(0.18, wallHeight + 0.25, 0.22)
  const postMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.42,
    metalness: 0.12,
  })
  const handleMesh = new THREE.Mesh(postGeo, postMat)
  handleMesh.name = `pickable-gizmo-${handleId}`
  handleMesh.position.set(clampedX, WORLD_Y_FLOOR + (wallHeight + 0.25) * 0.5, WORLD_Z_HALF * 0.92)
  handleMesh.userData = {
    isGizmo: true,
    handleId,
    price,
    minP,
    maxP,
    minSqrt,
    maxSqrt,
    useSqrt,
  }
  group.add(handleMesh)

  if (labelText) {
    const tagColor =
      colorHex === TACTICAL_PALETTE.gizmoStop
        ? '#9f3a2b'
        : colorHex === TACTICAL_PALETTE.gizmoTarget
          ? '#1f6f5b'
          : '#7c5826'
    const sp = createSpriteLabel(`⇄ ${labelText}`, { color: tagColor, scale: 0.35 })
    if (sp) {
      sp.position.set(clampedX, WORLD_Y_FLOOR + wallHeight + 0.34, WORLD_Z_HALF * 0.88)
      group.add(sp)
    }
  }

  return { group, pickMeshes: [handleMesh] }
}
