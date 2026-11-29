<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createStudioWebGLEngine } from '../../infrastructure/webgl/webglEngine.js'

const props = defineProps({
  surface3d: { type: Object, default: null },
  playbackFrames: { type: Array, default: () => [] },
  activeBarIndex: { type: Number, default: 0 },
  activeProbe: { type: Object, default: null },
  surfaceMode: { type: String, default: 'value' },
  surfacePolarity: { type: Number, default: 1 },
  cameraProjection: { type: String, default: 'perspective' },
  cameraPreset: { type: String, default: 'oblique' },
  cameraResetNonce: { type: Number, default: 0 },
})

const emit = defineEmits(['hover-probe', 'set-preset', 'toggle-projection', 'reset-camera'])

const canvasRef = ref(null)
const webglSupported = ref(true)
let engine = null

function syncScene() {
  if (!engine?.supported) return
  engine.updateScene({
    surface3d: props.surface3d,
    playbackFrames: props.playbackFrames,
    activeBarIndex: props.activeBarIndex,
    surfaceMode: props.surfaceMode,
    surfacePolarity: props.surfacePolarity,
  })
}

function onKeyDown(e) {
  const tag = e.target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
  if (e.key === 'r' || e.key === 'R') {
    emit('reset-camera')
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown)
  }
  engine = createStudioWebGLEngine({
    canvas: canvasRef.value,
    onHoverPick(hit) {
      if (hit?.kind === 'surface') {
        emit('hover-probe', { hIndex: hit.hIndex, pIndex: hit.pIndex })
      } else if (hit?.kind === 'bar') {
        const grid = props.surface3d?.grid
        if (Array.isArray(grid) && grid.length && grid[0]?.length) {
          emit('hover-probe', { hIndex: Math.floor(grid.length / 2), pIndex: Math.floor(grid[0].length / 2) })
        }
      }
    },
  })
  webglSupported.value = Boolean(engine?.supported)
  if (engine?.supported) {
    engine.setProjection(props.cameraProjection)
    engine.applyPreset(props.cameraPreset)
    syncScene()
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKeyDown)
  }
  engine?.dispose()
  engine = null
})

watch(
  [() => props.surface3d, () => props.activeBarIndex, () => props.surfaceMode, () => props.surfacePolarity],
  () => syncScene(),
  { flush: 'post' },
)

watch(
  () => props.cameraProjection,
  (proj) => {
    engine?.setProjection(proj)
  },
)

watch([() => props.cameraPreset, () => props.cameraResetNonce], ([preset]) => {
  engine?.applyPreset(preset)
})
</script>

<template>
  <section class="fs-canvas-card" aria-label="3D WebGL 公式曲面视口">
    <div class="fs-canvas-meta">
      <span>WebGL2 · OrbitControls 拖拽/滚轮 · GPU Raycaster 精确拾取</span>
      <div class="fs-cam-bar" role="group" aria-label="相机预设与投影">
        <button
          type="button"
          :class="{ active: cameraPreset === 'top' }"
          :aria-pressed="cameraPreset === 'top'"
          @click="emit('set-preset', 'top')"
        >
          俯视等高
        </button>
        <button
          type="button"
          :class="{ active: cameraPreset === 'side' }"
          :aria-pressed="cameraPreset === 'side'"
          @click="emit('set-preset', 'side')"
        >
          侧视悬崖
        </button>
        <button
          type="button"
          :class="{ active: cameraPreset === 'oblique' }"
          :aria-pressed="cameraPreset === 'oblique'"
          @click="emit('set-preset', 'oblique')"
        >
          时空斜轴
        </button>
        <button type="button" @click="emit('reset-camera')">复位 (R)</button>
        <button
          type="button"
          :class="{ active: cameraProjection === 'orthographic' }"
          :aria-pressed="cameraProjection === 'orthographic'"
          @click="emit('toggle-projection')"
        >
          {{ cameraProjection === 'orthographic' ? '透视视图 (Persp)' : '正交视图 (Ortho)' }}
        </button>
      </div>
    </div>

    <div class="fs-canvas-wrap">
      <canvas ref="canvasRef" class="fs-canvas" />
      <div v-if="!webglSupported" class="fs-webgl-fallback" role="status">
        当前环境未启用 WebGL2 上下文（离线/无头单测模式），纯数学曲面与 Raycaster 探针状态已就绪。
      </div>
      <div v-if="activeProbe" class="fs-probe-hud">
        <span>P={{ Number.isFinite(activeProbe.price) ? activeProbe.price.toFixed(2) : '—' }}</span>
        <span>H={{ activeProbe.horizonBars ?? '—' }}b</span>
        <span>V={{ Number.isFinite(activeProbe.value) ? activeProbe.value.toFixed(2) : '—' }}</span>
      </div>
    </div>
  </section>
</template>
