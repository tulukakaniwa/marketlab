import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { disposeObjectTree } from './webglAxesAndLabels.js'
import { createRaycasterPicker } from './webglRaycasterPicker.js'
import { buildBallisticsScene } from './webglSceneBallistics.js'
import { buildOuBarrierWaveScene } from './webglSceneOuWave.js'
import { buildSpacetimeScene } from './webglSceneSpacetime.js'
import { TACTICAL_PALETTE } from './webglTacticalPalette.js'

const PRESET_VECTORS = Object.freeze({
  oblique: new THREE.Vector3(5.6, 4.6, 6.2),
  top: new THREE.Vector3(0.01, 9.2, 0.01),
  side: new THREE.Vector3(0, 1.4, 8.6),
})

export function createStudioWebGLEngine({ canvas, onHoverPick, onGizmoDrag, onSurfacePin, onBarClick } = {}) {
  if (!canvas || typeof window === 'undefined') {
    return {
      supported: false,
      reason: 'no-canvas',
      updateScene() {},
      setProjection() {},
      applyPreset() {},
      dispose() {},
    }
  }

  let renderer
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
  } catch (err) {
    return {
      supported: false,
      reason: err?.message || 'webgl-unavailable',
      updateScene() {},
      setProjection() {},
      applyPreset() {},
      dispose() {},
    }
  }

  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NoToneMapping

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(TACTICAL_PALETTE.paperBg)

  const ambientLight = new THREE.AmbientLight(0xffffff, 1.35)
  const keyLight = new THREE.DirectionalLight(0xffffff, 0.95)
  keyLight.position.set(6, 11, 7)
  const fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.45)
  fillLight.position.set(-7, 5, -6)
  scene.add(ambientLight, keyLight, fillLight)

  const width = Math.max(320, canvas.clientWidth || 640)
  const height = Math.max(220, canvas.clientHeight || 420)
  const aspect = width / height
  renderer.setSize(width, height, false)

  const perspCamera = new THREE.PerspectiveCamera(42, aspect, 0.1, 150)
  perspCamera.position.copy(PRESET_VECTORS.oblique)
  const orthoHalf = 4.2
  const orthoCamera = new THREE.OrthographicCamera(
    -orthoHalf * aspect,
    orthoHalf * aspect,
    orthoHalf,
    -orthoHalf,
    0.1,
    150,
  )
  orthoCamera.position.copy(PRESET_VECTORS.oblique)

  let activeProjection = 'perspective'
  let activeCamera = perspCamera
  const controls = new OrbitControls(activeCamera, canvas)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.minDistance = 2.5
  controls.maxDistance = 28
  controls.maxPolarAngle = Math.PI * 0.495
  controls.target.set(0, 0, 0)
  controls.update()

  let controlsDragging = false
  const onControlStart = () => {
    controlsDragging = true
  }
  const onControlEnd = () => {
    controlsDragging = false
  }
  controls.addEventListener('start', onControlStart)
  controls.addEventListener('end', onControlEnd)

  let contentGroup = null
  let pickables = { surfaceMesh: null, barsMesh: null, gizmoMeshes: [] }

  const picker = createRaycasterPicker({
    canvas,
    getCamera: () => activeCamera,
    getPickables: () => pickables,
    getControlsDragging: () => controlsDragging,
    setControlsEnabled: (enabled) => {
      controls.enabled = Boolean(enabled)
      if (!enabled) controlsDragging = false
    },
    onHoverPick,
    onGizmoDrag,
    onSurfacePin,
    onBarClick,
  })
  scene.add(picker.marker)

  function syncOrthoBounds(w, h) {
    const asp = Math.max(0.2, w / Math.max(1, h))
    const dist = activeCamera.position.distanceTo(controls.target)
    const halfH = Math.max(1.8, dist * Math.tan((perspCamera.fov * Math.PI) / 360) * 0.92)
    orthoCamera.left = -halfH * asp
    orthoCamera.right = halfH * asp
    orthoCamera.top = halfH
    orthoCamera.bottom = -halfH
    orthoCamera.updateProjectionMatrix()
  }

  function resize(w, h) {
    const safeW = Math.max(240, Math.floor(w))
    const safeH = Math.max(180, Math.floor(h))
    const asp = safeW / safeH
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    renderer.setSize(safeW, safeH, false)
    perspCamera.aspect = asp
    perspCamera.updateProjectionMatrix()
    syncOrthoBounds(safeW, safeH)
  }

  let resizeObserver = null
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (rect) resize(rect.width, rect.height)
    })
    resizeObserver.observe(canvas)
  }

  function setProjection(nextProj) {
    const targetProj = nextProj === 'orthographic' ? 'orthographic' : 'perspective'
    if (targetProj === activeProjection) return
    const prev = activeCamera
    activeProjection = targetProj
    activeCamera = targetProj === 'orthographic' ? orthoCamera : perspCamera
    activeCamera.position.copy(prev.position)
    activeCamera.quaternion.copy(prev.quaternion)
    activeCamera.up.copy(prev.up)
    if (targetProj === 'orthographic') {
      syncOrthoBounds(canvas.clientWidth || width, canvas.clientHeight || height)
    } else {
      perspCamera.updateProjectionMatrix()
    }
    controls.object = activeCamera
    controls.update()
  }

  function applyPreset(preset = 'oblique') {
    const vec = PRESET_VECTORS[preset] ?? PRESET_VECTORS.oblique
    controls.target.set(0, 0, 0)
    activeCamera.position.copy(vec)
    activeCamera.lookAt(0, 0, 0)
    if (activeProjection === 'orthographic') {
      syncOrthoBounds(canvas.clientWidth || width, canvas.clientHeight || height)
    } else {
      perspCamera.updateProjectionMatrix()
    }
    controls.update()
  }

  function updateScene({
    surface3d,
    playbackFrames = [],
    activeBarIndex = 0,
    surfaceMode = 'value',
    surfacePolarity = 1,
    pinnedCoords = null,
    ghostSurface = null,
  } = {}) {
    if (contentGroup) {
      scene.remove(contentGroup)
      disposeObjectTree(contentGroup)
      contentGroup = null
    }
    picker.resetMarker()
    if (!surface3d?.grid?.length) {
      pickables = { surfaceMesh: null, barsMesh: null, gizmoMeshes: [] }
      return
    }

    const sceneId = surface3d.sceneId ?? 'tactical-ballistics'
    const built =
      sceneId === 'spacetime-surface'
        ? buildSpacetimeScene({
            surface3d,
            playbackFrames,
            activeBarIndex,
            surfaceMode,
            surfacePolarity,
            pinnedCoords,
            ghostSurface,
          })
        : sceneId === 'ou-barrier-wave'
          ? buildOuBarrierWaveScene({
              surface3d,
              surfaceMode,
              surfacePolarity,
              pinnedCoords,
              ghostSurface,
            })
          : buildBallisticsScene({
              surface3d,
              playbackFrames,
              activeBarIndex,
              surfaceMode,
              surfacePolarity,
              pinnedCoords,
              ghostSurface,
            })

    contentGroup = built.group
    scene.add(contentGroup)
    pickables = {
      surfaceMesh: built.surfaceMesh,
      barsMesh: built.barsMesh,
      gizmoMeshes: built.gizmoMeshes ?? [],
    }
  }

  let rafId = 0
  let disposed = false
  function renderLoop() {
    if (disposed) return
    rafId = requestAnimationFrame(renderLoop)
    controls.update()
    renderer.render(scene, activeCamera)
  }
  renderLoop()

  function dispose() {
    if (disposed) return
    disposed = true
    cancelAnimationFrame(rafId)
    if (resizeObserver) resizeObserver.disconnect()
    controls.removeEventListener('start', onControlStart)
    controls.removeEventListener('end', onControlEnd)
    controls.dispose()
    picker.dispose()
    if (contentGroup) disposeObjectTree(contentGroup)
    disposeObjectTree(scene)
    renderer.dispose()
  }

  return {
    supported: true,
    updateScene,
    setProjection,
    applyPreset,
    getDebugInfo: () => ({
      projection: activeProjection,
      hasSurface: Boolean(pickables.surfaceMesh),
      gizmoCount: pickables.gizmoMeshes?.length ?? 0,
    }),
    dispose,
  }
}
