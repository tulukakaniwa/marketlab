import * as THREE from 'three'
import { WORLD_Y_FLOOR } from './webglAxesAndLabels.js'
import { mapWorldXToPrice } from './webglSurfaceMeshBuilder.js'
import { TACTICAL_PALETTE } from './webglTacticalPalette.js'

export function createRaycasterPicker({
  canvas,
  getCamera,
  getPickables,
  getControlsDragging,
  setControlsEnabled,
  onHoverPick,
  onGizmoDrag,
  onSurfacePin,
  onBarClick,
}) {
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(WORLD_Y_FLOOR + 0.6))
  const planeHit = new THREE.Vector3()
  let lastKey = ''
  let dragSession = null
  let pointerDownPos = null

  const ringGeo = new THREE.RingGeometry(0.08, 0.13, 24)
  ringGeo.rotateX(-Math.PI * 0.5)
  const ringMat = new THREE.MeshBasicMaterial({
    color: TACTICAL_PALETTE.pinAccent,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.92,
    depthTest: false,
  })
  const marker = new THREE.Mesh(ringGeo, ringMat)
  marker.visible = false
  marker.renderOrder = 999

  function setRayFromClient(clientX, clientY) {
    if (!canvas) return false
    const camera = getCamera?.()
    if (!camera) return false
    const rect = canvas.getBoundingClientRect()
    if (!(rect.width > 0 && rect.height > 0)) return false
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(ndc, camera)
    return true
  }

  function pickAtClient(clientX, clientY) {
    if (!canvas || dragSession || getControlsDragging?.()) return null
    const pickables = getPickables?.()
    if (!pickables || !setRayFromClient(clientX, clientY)) return null

    if (Array.isArray(pickables.gizmoMeshes) && pickables.gizmoMeshes.length > 0) {
      const gHits = raycaster.intersectObjects(pickables.gizmoMeshes, false)
      if (gHits.length > 0 && gHits[0].object?.userData?.isGizmo) {
        canvas.style.cursor = 'ew-resize'
        const ud = gHits[0].object.userData
        return { kind: 'gizmo', handleId: ud.handleId, price: ud.price, userData: ud }
      }
    }

    if (pickables.barsMesh) {
      const barHits = raycaster.intersectObject(pickables.barsMesh, false)
      if (barHits.length > 0 && Number.isInteger(barHits[0].instanceId)) {
        canvas.style.cursor = 'pointer'
        const idx = barHits[0].instanceId
        const barIndex = pickables.barsMesh.userData?.barOffset ? pickables.barsMesh.userData.barOffset + idx : idx
        marker.position.copy(barHits[0].point)
        marker.position.y += 0.05
        marker.visible = true
        const key = `b:${barIndex}`
        if (key !== lastKey) {
          lastKey = key
          onHoverPick?.({ kind: 'bar', barIndex })
        }
        return { kind: 'bar', barIndex }
      }
    }

    if (pickables.surfaceMesh) {
      const hits = raycaster.intersectObject(pickables.surfaceMesh, false)
      if (hits.length > 0) {
        canvas.style.cursor = 'crosshair'
        const hit = hits[0]
        const { hCount, pCount } = pickables.surfaceMesh.userData
        if (hit.uv && hCount > 0 && pCount > 0) {
          const pIndex = Math.max(0, Math.min(pCount - 1, Math.round(hit.uv.x * (pCount - 1))))
          const hIndex = Math.max(0, Math.min(hCount - 1, Math.round(hit.uv.y * (hCount - 1))))
          marker.position.copy(hit.point)
          marker.position.y += 0.04
          marker.visible = true
          const key = `s:${hIndex}:${pIndex}`
          if (key !== lastKey) {
            lastKey = key
            onHoverPick?.({ kind: 'surface', hIndex, pIndex })
          }
          return { kind: 'surface', hIndex, pIndex }
        }
      }
    }

    canvas.style.cursor = 'grab'
    return null
  }

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return
    pointerDownPos = { x: e.clientX, y: e.clientY }
    const pickables = getPickables?.()
    if (!pickables?.gizmoMeshes?.length || !setRayFromClient(e.clientX, e.clientY)) return
    const gHits = raycaster.intersectObjects(pickables.gizmoMeshes, false)
    if (gHits.length > 0 && gHits[0].object?.userData?.isGizmo) {
      const ud = gHits[0].object.userData
      dragSession = {
        handleId: ud.handleId,
        minP: ud.minP,
        maxP: ud.maxP,
        minSqrt: ud.minSqrt,
        maxSqrt: ud.maxSqrt,
        useSqrt: Boolean(ud.useSqrt),
      }
      setControlsEnabled?.(false)
      if (canvas) canvas.style.cursor = 'ew-resize'
      e.stopPropagation?.()
    }
  }

  function onPointerMove(e) {
    if (dragSession) {
      if (!setRayFromClient(e.clientX, e.clientY)) return
      if (raycaster.ray.intersectPlane(dragPlane, planeHit)) {
        const nextPrice = mapWorldXToPrice(
          planeHit.x,
          dragSession.minP,
          dragSession.maxP,
          dragSession.minSqrt,
          dragSession.maxSqrt,
          dragSession.useSqrt,
        )
        if (Number.isFinite(nextPrice) && nextPrice > 0) {
          onGizmoDrag?.({ handleId: dragSession.handleId, price: nextPrice })
        }
      }
      return
    }
    pickAtClient(e.clientX, e.clientY)
  }

  function onPointerUp(e) {
    if (dragSession) {
      dragSession = null
      setControlsEnabled?.(true)
      if (canvas) canvas.style.cursor = 'grab'
      pointerDownPos = null
      return
    }
    if (!pointerDownPos) return
    const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y)
    pointerDownPos = null
    if (moved > 5) return

    const hit = pickAtClient(e.clientX, e.clientY)
    if (hit?.kind === 'bar' && Number.isInteger(hit.barIndex)) {
      onBarClick?.(hit.barIndex)
    } else if (hit?.kind === 'surface') {
      onSurfacePin?.({ hIndex: hit.hIndex, pIndex: hit.pIndex })
    }
  }

  function onPointerLeave() {
    if (dragSession) {
      dragSession = null
      setControlsEnabled?.(true)
    }
    marker.visible = false
    lastKey = ''
    if (canvas) canvas.style.cursor = 'grab'
  }

  canvas?.addEventListener('pointerdown', onPointerDown)
  canvas?.addEventListener('pointermove', onPointerMove)
  canvas?.addEventListener('pointerup', onPointerUp)
  canvas?.addEventListener('pointerleave', onPointerLeave)

  return {
    marker,
    pickAtClient,
    resetMarker() {
      marker.visible = false
      lastKey = ''
    },
    dispose() {
      canvas?.removeEventListener('pointerdown', onPointerDown)
      canvas?.removeEventListener('pointermove', onPointerMove)
      canvas?.removeEventListener('pointerup', onPointerUp)
      canvas?.removeEventListener('pointerleave', onPointerLeave)
      ringGeo.dispose()
      ringMat.dispose()
    },
  }
}
