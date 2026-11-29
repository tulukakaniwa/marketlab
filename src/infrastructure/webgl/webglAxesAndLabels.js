import * as THREE from 'three'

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
  { color = '#cbd5e1', bg = 'rgba(15, 23, 42, 0.78)', fontSize = 24, scale = 0.75 } = {},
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
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)'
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
  xTitle = 'P (Spot)',
  yTitle = 'V(P) / Bleed',
  zTitle = 'H_bars',
  minPrice = null,
  maxPrice = null,
  minH = null,
  maxH = null,
} = {}) {
  const group = new THREE.Group()
  group.name = 'axes-and-grid'

  const grid = new THREE.GridHelper(WORLD_X_HALF * 2, 12, 0x334155, 0x1e293b)
  grid.position.set(0, WORLD_Y_FLOOR, 0)
  grid.scale.set(1, 1, WORLD_Z_HALF / WORLD_X_HALF)
  group.add(grid)

  // Subtle bounding frame on floor
  const framePts = [
    new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR + 0.005, -WORLD_Z_HALF),
    new THREE.Vector3(WORLD_X_HALF, WORLD_Y_FLOOR + 0.005, -WORLD_Z_HALF),
    new THREE.Vector3(WORLD_X_HALF, WORLD_Y_FLOOR + 0.005, WORLD_Z_HALF),
    new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR + 0.005, WORLD_Z_HALF),
  ]
  const frameGeo = new THREE.BufferGeometry().setFromPoints(framePts)
  const frameLine = new THREE.LineLoop(
    frameGeo,
    new THREE.LineBasicMaterial({ color: 0x475569, transparent: true, opacity: 0.7 }),
  )
  group.add(frameLine)

  // X / Y / Z axis lines originating at (-WORLD_X_HALF, WORLD_Y_FLOOR, -WORLD_Z_HALF)
  const origin = new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR, -WORLD_Z_HALF)
  const addAxis = (end, color) => {
    const geo = new THREE.BufferGeometry().setFromPoints([origin, end])
    group.add(new THREE.Line(geo, new THREE.LineBasicMaterial({ color })))
  }
  addAxis(new THREE.Vector3(WORLD_X_HALF + 0.35, WORLD_Y_FLOOR, -WORLD_Z_HALF), 0x38bdf8)
  addAxis(new THREE.Vector3(-WORLD_X_HALF, 1.85, -WORLD_Z_HALF), 0x10b981)
  addAxis(new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR, WORLD_Z_HALF + 0.35), 0xf59e0b)

  const addLabel = (txt, pos, opts) => {
    const sp = createSpriteLabel(txt, opts)
    if (sp) {
      sp.position.copy(pos)
      group.add(sp)
    }
  }

  addLabel(xTitle, new THREE.Vector3(0, WORLD_Y_FLOOR - 0.15, WORLD_Z_HALF + 0.45), { color: '#7dd3fc', scale: 0.46 })
  addLabel(yTitle, new THREE.Vector3(-WORLD_X_HALF - 0.35, 1.9, -WORLD_Z_HALF), { color: '#6ee7b7', scale: 0.44 })
  addLabel(zTitle, new THREE.Vector3(-WORLD_X_HALF - 0.5, WORLD_Y_FLOOR + 0.05, 0), { color: '#fcd34d', scale: 0.44 })

  if (Number.isFinite(minPrice) && Number.isFinite(maxPrice)) {
    const fmt = (p) => (p >= 1000 ? p.toFixed(0) : p >= 10 ? p.toFixed(2) : p.toFixed(4))
    addLabel(fmt(minPrice), new THREE.Vector3(-WORLD_X_HALF, WORLD_Y_FLOOR - 0.12, WORLD_Z_HALF + 0.25), {
      scale: 0.34,
    })
    addLabel(fmt((minPrice + maxPrice) * 0.5), new THREE.Vector3(0, WORLD_Y_FLOOR - 0.12, WORLD_Z_HALF + 0.25), {
      scale: 0.34,
    })
    addLabel(fmt(maxPrice), new THREE.Vector3(WORLD_X_HALF, WORLD_Y_FLOOR - 0.12, WORLD_Z_HALF + 0.25), { scale: 0.34 })
  }
  if (Number.isFinite(minH) && Number.isFinite(maxH)) {
    addLabel(`${Math.round(minH)}b`, new THREE.Vector3(WORLD_X_HALF + 0.4, WORLD_Y_FLOOR + 0.05, -WORLD_Z_HALF), {
      scale: 0.34,
    })
    addLabel(`${Math.round(maxH)}b`, new THREE.Vector3(WORLD_X_HALF + 0.4, WORLD_Y_FLOOR + 0.05, WORLD_Z_HALF), {
      scale: 0.34,
    })
  }

  return group
}
