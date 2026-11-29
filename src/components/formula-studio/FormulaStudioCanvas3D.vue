<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps({
  surface3d: { type: Object, default: null },
  playbackFrames: { type: Array, default: () => [] },
  activeBarIndex: { type: Number, default: 0 },
  activeProbe: { type: Object, default: null },
  surfaceMode: { type: String, default: 'value' },
  camera: { type: Object, required: true },
})

const emit = defineEmits(['update:camera', 'hover-probe'])

const canvasRef = ref(null)
let resizeObserver = null
let dragState = null
let projectedCells = []

function projectPoint(nx, ny, nz, width, height, cam) {
  const cosY = Math.cos(cam.yaw)
  const sinY = Math.sin(cam.yaw)
  const cosP = Math.cos(cam.pitch)
  const sinP = Math.sin(cam.pitch)

  const x1 = nx * cosY - ny * sinY
  const y1 = nx * sinY + ny * cosY
  const z1 = nz

  const y2 = y1 * cosP - z1 * sinP
  const z2 = y1 * sinP + z1 * cosP

  const depth = 3.2 - y2
  const scale = (Math.min(width, height) * 0.62 * cam.zoom) / Math.max(0.8, depth)
  return {
    sx: width * 0.5 + x1 * scale,
    sy: height * 0.56 - z2 * scale,
    depth,
  }
}

function zMetric(cell, mode) {
  if (mode === 'curvature') return Number.isFinite(cell.curvature) ? cell.curvature : 0
  return Number.isFinite(cell.value) ? cell.value : cell.price
}

function draw() {
  const canvas = canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const width = Math.max(320, Math.floor(rect.width || canvas.clientWidth || 640))
  const height = Math.max(220, Math.floor(rect.height || canvas.clientHeight || 400))
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1
  if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
    canvas.width = Math.floor(width * dpr)
    canvas.height = Math.floor(height * dpr)
  }

  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const grid = props.surface3d?.grid
  if (!Array.isArray(grid) || !grid.length || !grid[0]?.length) {
    projectedCells = []
    drawWarmupPlaceholder(ctx, width, height)
    return
  }

  const hCount = grid.length
  const pCount = grid[0].length
  const minP = grid[0][0].price
  const maxP = grid[0][pCount - 1].price
  const minSqrt = grid[0][0].sqrtPrice
  const maxSqrt = grid[0][pCount - 1].sqrtPrice

  let minZ = Infinity
  let maxZ = -Infinity
  for (let h = 0; h < hCount; h += 1) {
    for (let p = 0; p < pCount; p += 1) {
      const z = zMetric(grid[h][p], props.surfaceMode)
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
  }
  const zSpan = Math.max(1e-12, maxZ - minZ)
  const useSqrtX = props.surfaceMode === 'sqrt-linear'

  const screenGrid = []
  projectedCells = []
  for (let h = 0; h < hCount; h += 1) {
    const ny = (h / Math.max(1, hCount - 1)) * 1.7 - 0.85
    const rowPts = []
    for (let p = 0; p < pCount; p += 1) {
      const cell = grid[h][p]
      const xFrac = useSqrtX
        ? (cell.sqrtPrice - minSqrt) / Math.max(1e-12, maxSqrt - minSqrt)
        : (cell.price - minP) / Math.max(1e-12, maxP - minP)
      const nx = xFrac * 2 - 1
      const nz = ((zMetric(cell, props.surfaceMode) - minZ) / zSpan) * 1.15 - 0.55
      const proj = projectPoint(nx, ny, nz, width, height, props.camera)
      const pt = { ...proj, cell, nx, ny, nz }
      rowPts.push(pt)
      projectedCells.push(pt)
    }
    screenGrid.push(rowPts)
  }

  drawBaseAxes(ctx, width, height, props.camera, useSqrtX)

  // Draw surface quads back-to-front by average depth
  const quads = []
  for (let h = 0; h < hCount - 1; h += 1) {
    for (let p = 0; p < pCount - 1; p += 1) {
      const a = screenGrid[h][p]
      const b = screenGrid[h][p + 1]
      const c = screenGrid[h + 1][p + 1]
      const d = screenGrid[h + 1][p]
      quads.push({
        pts: [a, b, c, d],
        depth: (a.depth + b.depth + c.depth + d.depth) * 0.25,
        inRange: a.cell.inRange && b.cell.inRange,
        zone: a.cell.zone,
      })
    }
  }
  quads.sort((q1, q2) => q2.depth - q1.depth)

  for (const q of quads) {
    ctx.beginPath()
    ctx.moveTo(q.pts[0].sx, q.pts[0].sy)
    ctx.lineTo(q.pts[1].sx, q.pts[1].sy)
    ctx.lineTo(q.pts[2].sx, q.pts[2].sy)
    ctx.lineTo(q.pts[3].sx, q.pts[3].sy)
    ctx.closePath()
    ctx.fillStyle = q.inRange
      ? 'rgba(16, 185, 129, 0.24)'
      : q.zone === 'upper-cliff'
        ? 'rgba(245, 158, 11, 0.20)'
        : 'rgba(244, 63, 94, 0.18)'
    ctx.fill()
    ctx.strokeStyle = q.inRange ? 'rgba(16, 185, 129, 0.45)' : 'rgba(148, 163, 184, 0.28)'
    ctx.lineWidth = 0.8
    ctx.stroke()
  }

  drawLadderRungs(ctx, width, height, minP, maxP, minSqrt, maxSqrt, minZ, zSpan, useSqrtX)
  drawPriceTrail(ctx, width, height, minP, maxP, minSqrt, maxSqrt, minZ, zSpan, useSqrtX)
  drawProbeMarker(ctx, screenGrid)
}

function drawBaseAxes(ctx, width, height, cam, useSqrtX) {
  const corners = [
    projectPoint(-1, -0.85, -0.6, width, height, cam),
    projectPoint(1, -0.85, -0.6, width, height, cam),
    projectPoint(1, 0.85, -0.6, width, height, cam),
    projectPoint(-1, 0.85, -0.6, width, height, cam),
  ]
  ctx.beginPath()
  ctx.moveTo(corners[0].sx, corners[0].sy)
  for (let i = 1; i < corners.length; i += 1) ctx.lineTo(corners[i].sx, corners[i].sy)
  ctx.closePath()
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)'
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.fillStyle = '#94a3b8'
  ctx.font = '11px monospace'
  ctx.fillText(useSqrtX ? '√P (等曲率线性坐标)' : 'P (Spot Price)', corners[1].sx - 75, corners[1].sy + 14)
  ctx.fillText('H_bars (周期)', corners[3].sx - 20, corners[3].sy + 14)
}

function drawLadderRungs(ctx, width, height, minP, maxP, minSqrt, maxSqrt, minZ, zSpan, useSqrtX) {
  const rungs = props.surface3d?.sqrtLinearization?.rungs
  if (!Array.isArray(rungs) || !rungs.length) return
  for (const r of rungs) {
    const px = r.limitPrice
    const xFrac = useSqrtX
      ? (Math.sqrt(px) - minSqrt) / Math.max(1e-12, maxSqrt - minSqrt)
      : (px - minP) / Math.max(1e-12, maxP - minP)
    const nx = Math.max(-1.05, Math.min(1.05, xFrac * 2 - 1))
    const p0 = projectPoint(nx, -0.85, -0.58, width, height, props.camera)
    const p1 = projectPoint(nx, 0.85, -0.58, width, height, props.camera)
    ctx.beginPath()
    ctx.moveTo(p0.sx, p0.sy)
    ctx.lineTo(p1.sx, p1.sy)
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)'
    ctx.setLineDash([4, 3])
    ctx.lineWidth = 1.2
    ctx.stroke()
    ctx.setLineDash([])
  }
}

function drawPriceTrail(ctx, width, height, minP, maxP, minSqrt, maxSqrt, minZ, zSpan, useSqrtX) {
  const frames = props.playbackFrames
  if (!Array.isArray(frames) || !frames.length) return
  const end = Math.max(0, Math.min(frames.length - 1, props.activeBarIndex))
  const start = Math.max(0, end - 24)
  if (!props.surface3d?.deltaBand) return

  const pts = []
  for (let i = start; i <= end; i += 1) {
    const f = frames[i]
    const px = f.markPrice
    const xFrac = useSqrtX
      ? (Math.sqrt(px) - minSqrt) / Math.max(1e-12, maxSqrt - minSqrt)
      : (px - minP) / Math.max(1e-12, maxP - minP)
    const nx = Math.max(-1.1, Math.min(1.1, xFrac * 2 - 1))
    const rawZ = props.surfaceMode === 'curvature' ? (f.curvature ?? 0) : (f.valueAtMark ?? px)
    const nz = Math.max(-0.6, Math.min(0.8, ((rawZ - minZ) / zSpan) * 1.15 - 0.55))
    const ny = ((i - start) / Math.max(1, end - start)) * 1.4 - 0.7
    pts.push(projectPoint(nx, ny, nz + 0.08, width, height, props.camera))
  }

  if (pts.length > 1) {
    ctx.beginPath()
    ctx.moveTo(pts[0].sx, pts[0].sy)
    for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i].sx, pts[i].sy)
    ctx.strokeStyle = '#38bdf8'
    ctx.lineWidth = 2
    ctx.stroke()
  }
  const head = pts.at(-1)
  if (head) {
    ctx.beginPath()
    ctx.arc(head.sx, head.sy, 5, 0, Math.PI * 2)
    ctx.fillStyle = '#f59e0b'
    ctx.fill()
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 1.5
    ctx.stroke()
  }
}

function drawProbeMarker(ctx, screenGrid) {
  const probe = props.activeProbe
  if (!probe) return
  const pt = screenGrid[probe.hIndex]?.[probe.pIndex]
  if (!pt) return
  ctx.beginPath()
  ctx.arc(pt.sx, pt.sy, 5.5, 0, Math.PI * 2)
  ctx.fillStyle = '#10b981'
  ctx.fill()
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 1.5
  ctx.stroke()
}

function drawWarmupPlaceholder(ctx, width, height) {
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)'
  ctx.lineWidth = 1
  for (let i = 1; i < 6; i += 1) {
    const y = (height / 6) * i
    ctx.beginPath()
    ctx.moveTo(24, y)
    ctx.lineTo(width - 24, y)
    ctx.stroke()
  }
  ctx.fillStyle = '#94a3b8'
  ctx.font = '12px sans-serif'
  ctx.fillText('正在对齐实盘 K 线与 3D GetDelta 曲面…', 28, 36)
}

function findNearestProbe(clientX, clientY) {
  const canvas = canvasRef.value
  if (!canvas || !projectedCells.length) return null
  const rect = canvas.getBoundingClientRect()
  const mx = clientX - rect.left
  const my = clientY - rect.top
  let bestInRange = null
  let bestInRangeDist = Infinity
  let bestAny = null
  let bestAnyDist = Infinity
  for (const pt of projectedCells) {
    const dx = pt.sx - mx
    const dy = pt.sy - my
    const d2 = dx * dx + dy * dy
    if (d2 < bestAnyDist) {
      bestAnyDist = d2
      bestAny = pt.cell
    }
    if (pt.cell.inRange && pt.cell.curvature < 0 && d2 < bestInRangeDist) {
      bestInRangeDist = d2
      bestInRange = pt.cell
    }
  }
  return bestInRange ?? bestAny
}

function onPointerDown(e) {
  dragState = {
    x: e.clientX,
    y: e.clientY,
    yaw: props.camera.yaw,
    pitch: props.camera.pitch,
  }
}

function onPointerMove(e) {
  if (dragState) {
    const dx = e.clientX - dragState.x
    const dy = e.clientY - dragState.y
    emit('update:camera', {
      yaw: dragState.yaw + dx * 0.008,
      pitch: dragState.pitch + dy * 0.006,
    })
  }
  const snapped = findNearestProbe(e.clientX, e.clientY)
  if (snapped) emit('hover-probe', snapped)
}

function onPointerUp() {
  dragState = null
}

function onWheel(e) {
  const factor = e.deltaY < 0 ? 1.08 : 0.92
  emit('update:camera', { zoom: props.camera.zoom * factor })
}

onMounted(() => {
  draw()
  if (typeof ResizeObserver !== 'undefined' && canvasRef.value) {
    resizeObserver = new ResizeObserver(() => draw())
    resizeObserver.observe(canvasRef.value)
  }
})

onBeforeUnmount(() => {
  if (resizeObserver) resizeObserver.disconnect()
})

watch(
  [
    () => props.surface3d,
    () => props.activeBarIndex,
    () => props.surfaceMode,
    () => props.activeProbe,
    () => props.camera.yaw,
    () => props.camera.pitch,
    () => props.camera.zoom,
  ],
  () => draw(),
  { flush: 'post' },
)
</script>

<template>
  <section class="fs-canvas-card" aria-label="3D 公式曲面视口">
    <div class="fs-canvas-meta">
      <span>拖拽旋转 · 滚轮缩放 · 悬停探针读取即时曲面</span>
      <span>视角 yaw {{ camera.yaw.toFixed(2) }} · zoom {{ camera.zoom.toFixed(2) }}x</span>
    </div>
    <canvas
      ref="canvasRef"
      class="fs-canvas"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @wheel.prevent="onWheel"
    />
  </section>
</template>
