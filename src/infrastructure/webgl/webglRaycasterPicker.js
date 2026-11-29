import * as THREE from 'three'

export function createRaycasterPicker({ canvas, getCamera, getPickables, getControlsDragging, onHoverPick }) {
  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  let lastKey = ''

  const ringGeo = new THREE.RingGeometry(0.08, 0.13, 24)
  ringGeo.rotateX(-Math.PI * 0.5)
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x34d399,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  })
  const marker = new THREE.Mesh(ringGeo, ringMat)
  marker.visible = false
  marker.renderOrder = 999

  function pickAtClient(clientX, clientY) {
    if (!canvas || getControlsDragging?.()) return null
    const camera = getCamera?.()
    const pickables = getPickables?.()
    if (!camera || !pickables?.surfaceMesh) return null

    const rect = canvas.getBoundingClientRect()
    if (!(rect.width > 0 && rect.height > 0)) return null
    ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1
    ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1
    raycaster.setFromCamera(ndc, camera)

    const hits = raycaster.intersectObject(pickables.surfaceMesh, false)
    if (hits.length > 0) {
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

    if (pickables.barsMesh) {
      const barHits = raycaster.intersectObject(pickables.barsMesh, false)
      if (barHits.length > 0 && Number.isInteger(barHits[0].instanceId)) {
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

    return null
  }

  function onPointerMove(e) {
    pickAtClient(e.clientX, e.clientY)
  }

  function onPointerLeave() {
    marker.visible = false
    lastKey = ''
  }

  canvas?.addEventListener('pointermove', onPointerMove)
  canvas?.addEventListener('pointerleave', onPointerLeave)

  return {
    marker,
    pickAtClient,
    resetMarker() {
      marker.visible = false
      lastKey = ''
    },
    dispose() {
      canvas?.removeEventListener('pointermove', onPointerMove)
      canvas?.removeEventListener('pointerleave', onPointerLeave)
      ringGeo.dispose()
      ringMat.dispose()
    },
  }
}
