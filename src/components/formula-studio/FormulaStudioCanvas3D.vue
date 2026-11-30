<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { createStudioWebGLEngine } from '../../infrastructure/webgl/webglEngine.js'

const props = defineProps({
  surface3d: { type: Object, default: null },
  playbackFrames: { type: Array, default: () => [] },
  activeBarIndex: { type: Number, default: 0 },
  activeProbe: { type: Object, default: null },
  pinnedCoords: { type: Object, default: null },
  ghostSurface: { type: Object, default: null },
  baseline: { type: Object, default: null },
  surfaceMode: { type: String, default: 'value' },
  surfacePolarity: { type: Number, default: 1 },
  cameraProjection: { type: String, default: 'perspective' },
  cameraPreset: { type: String, default: 'oblique' },
  cameraResetNonce: { type: Number, default: 0 },
})

const emit = defineEmits([
  'hover-probe',
  'gizmo-drag',
  'pin-probe',
  'bar-click',
  'set-preset',
  'toggle-projection',
  'reset-camera',
  'toggle-ghost',
  'clear-pin',
  'step-bar',
  'toggle-play',
])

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
    pinnedCoords: props.pinnedCoords,
    ghostSurface: props.ghostSurface,
  })
}

function onKeyDown(e) {
  const tag = e.target?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
  if (e.key === 'r' || e.key === 'R') {
    emit('reset-camera')
  } else if (e.key === 'o' || e.key === 'O') {
    emit('toggle-projection')
  } else if (e.key === 'g' || e.key === 'G') {
    emit('toggle-ghost')
  } else if (e.key === 'Escape') {
    emit('clear-pin')
  } else if (e.key === '[') {
    emit('step-bar', -1)
  } else if (e.key === ']') {
    emit('step-bar', 1)
  } else if (e.key === ' ' && tag !== 'BUTTON') {
    e.preventDefault()
    emit('toggle-play')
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
      }
    },
    onGizmoDrag(payload) {
      emit('gizmo-drag', payload)
    },
    onSurfacePin(coords) {
      emit('pin-probe', coords)
    },
    onBarClick(barIndex) {
      emit('bar-click', barIndex)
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
  [
    () => props.surface3d,
    () => props.activeBarIndex,
    () => props.surfaceMode,
    () => props.surfacePolarity,
    () => props.pinnedCoords,
    () => props.ghostSurface,
  ],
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
  <section class="fs-canvas-card" aria-label="3D WebGL 战术推演视口">
    <div class="fs-canvas-meta">
      <span class="fs-hint-strip">
        操作：拖拽立柱改止损/止盈/上下轨 · 单击曲面锁钉剖面 · 单击K线柱跳帧 · <code>G</code>残影 ·
        <code>[ / ]</code>步进
      </span>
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
          侧视防线
        </button>
        <button
          type="button"
          :class="{ active: cameraPreset === 'oblique' }"
          :aria-pressed="cameraPreset === 'oblique'"
          @click="emit('set-preset', 'oblique')"
        >
          战术斜轴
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
        当前环境未启用 WebGL2 上下文（离线/无头单测模式），三维弹道、正交剖面与手柄反算状态已就绪。
      </div>

      <div class="fs-legend-hud">
        <span class="fs-zone-dot is-pos">正期望区</span>
        <span class="fs-zone-dot is-dead">手续费死区</span>
        <span class="fs-zone-dot is-neg">负期望/止损区</span>
        <span class="fs-zone-dot is-contour">EV=0 平衡线</span>
      </div>

      <div v-if="activeProbe" class="fs-probe-hud">
        <span v-if="pinnedCoords" class="fs-pin-flag">已锁钉</span>
        <span>P={{ Number.isFinite(activeProbe.price) ? activeProbe.price.toFixed(2) : '—' }}</span>
        <span>H={{ activeProbe.horizonBars ?? '—' }}b</span>
        <span>V={{ Number.isFinite(activeProbe.value) ? activeProbe.value.toFixed(2) : '—' }}</span>
        <span v-if="Number.isFinite(baseline?.uTargetProb)">u={{ (baseline.uTargetProb * 100).toFixed(1) }}%</span>
        <span v-if="Number.isFinite(baseline?.expectedNetBps)">EV={{ baseline.expectedNetBps.toFixed(1) }}bps</span>
      </div>
    </div>
  </section>
</template>
