<script setup>
import { onMounted, ref, watch } from 'vue'
import { useLabStore } from '../../stores/labStore.js'
import { useFormulaStudio } from '../../composables/useFormulaStudio.js'
import FormulaStudioCanvas3D from './FormulaStudioCanvas3D.vue'
import FormulaStudioTelemetry from './FormulaStudioTelemetry.vue'
import FormulaStudioPlaybackStrip from './FormulaStudioPlaybackStrip.vue'
import '../../styles/formula-studio.css'

const emit = defineEmits(['back'])
const lab = useLabStore()
const studio = useFormulaStudio(lab)

const intervals = ['5m', '15m', '1h', '4h', '1d']
const pairInput = ref('')

watch(
  () => lab.source?.symbol,
  (sym) => {
    if (sym) pairInput.value = String(sym).toUpperCase()
  },
  { immediate: true },
)

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.title = '3D 公式沙盘 · Market Lab'
  }
})

function onSelectPreset(event) {
  const sym = String(event.target.value || '')
    .trim()
    .toUpperCase()
  if (!sym) return
  pairInput.value = sym
  lab.loadCustomCryptoPair(sym, lab.activeInterval)
}

function onSubmitPair() {
  const sym = pairInput.value.trim().toUpperCase()
  if (!sym) return
  lab.loadCustomCryptoPair(sym, lab.activeInterval)
}
</script>

<template>
  <main class="formula-studio" data-formula-studio>
    <header class="fs-header">
      <div class="fs-header-left">
        <button type="button" @click="emit('back')">← 返回工作台</button>
        <h1 class="fs-title">3D 公式沙盘 · 实盘直驱</h1>
        <span class="fs-badge" :class="{ 'is-live': lab.cryptoFeedState?.mode === 'live' }">
          {{ lab.source?.symbol || 'BTCUSDT' }} · {{ lab.activeInterval }} ·
          {{ lab.cryptoFeedState?.mode === 'live' ? '实时' : '静态兜底' }}
        </span>
      </div>

      <div class="fs-header-controls">
        <div class="fs-tf-group" role="group" aria-label="沙盘周期切换">
          <button
            v-for="tf in intervals"
            :key="tf"
            type="button"
            :class="{ active: lab.activeInterval === tf }"
            @click="lab.setIntradayInterval(tf)"
          >
            {{ tf }}
          </button>
        </div>

        <form class="fs-pair-form" @submit.prevent="onSubmitPair">
          <select
            v-if="lab.cryptoPresets?.length"
            aria-label="预设标的"
            :value="lab.cryptoPresets.some((p) => p.symbol === lab.source?.symbol) ? lab.source.symbol : ''"
            @change="onSelectPreset"
          >
            <option value="" disabled>预设币对</option>
            <option v-for="p in lab.cryptoPresets" :key="p.symbol" :value="p.symbol">{{ p.symbol }}</option>
          </select>
          <input
            class="fs-pair-input"
            type="text"
            aria-label="自定义 USDT 交易对"
            :value="pairInput"
            @input="pairInput = $event.target.value"
          />
          <button type="submit">切换</button>
        </form>

        <div class="fs-mode-group" role="group" aria-label="曲面视图模式">
          <button
            type="button"
            :class="{ active: studio.surfaceMode.value === 'value' }"
            @click="studio.setSurfaceMode('value')"
          >
            V(P) 收益曲面
          </button>
          <button
            type="button"
            :class="{ active: studio.surfaceMode.value === 'curvature' }"
            @click="studio.setSurfaceMode('curvature')"
          >
            V''(P) 曲率井
          </button>
          <button
            type="button"
            :class="{ active: studio.surfaceMode.value === 'sqrt-linear' }"
            @click="studio.setSurfaceMode('sqrt-linear')"
          >
            √P 线性化
          </button>
        </div>
      </div>
    </header>

    <div class="fs-workspace">
      <FormulaStudioCanvas3D
        :surface3d="studio.surface3d.value"
        :playback-frames="studio.playback.value.frames"
        :active-bar-index="studio.activeBarIndex.value"
        :active-probe="studio.activeProbe.value"
        :surface-mode="studio.surfaceMode.value"
        :camera="studio.camera"
        @update:camera="studio.setCamera"
        @hover-probe="studio.setHoverCoords"
      />

      <FormulaStudioTelemetry
        :baseline="studio.baseline.value"
        :surface3d="studio.surface3d.value"
        :active-probe="studio.activeProbe.value"
        :woodbury="studio.woodbury.value"
        :tuning="studio.tuning"
        @set-tuning="studio.setTuning"
        @reset-tuning="studio.resetTuning"
      />
    </div>

    <FormulaStudioPlaybackStrip
      :active-frame="studio.activeFrame.value"
      :active-bar-index="studio.activeBarIndex.value"
      :total-bars="studio.playback.value.frames.length"
      :playing="studio.playing.value"
      :speed="studio.speed.value"
      @toggle-play="studio.togglePlaying"
      @step="studio.stepPlayback"
      @seek="studio.setPlaybackCursor"
      @jump-latest="studio.jumpToLatest"
      @set-speed="studio.setSpeed"
    />
  </main>
</template>
