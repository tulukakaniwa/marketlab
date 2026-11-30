<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useLabStore } from '../../stores/labStore.js'
import { useFormulaStudio } from '../../composables/useFormulaStudio.js'
import FormulaStudioCanvas3D from './FormulaStudioCanvas3D.vue'
import FormulaStudioPrdBar from './FormulaStudioPrdBar.vue'
import FormulaStudioSliceAndGhostCard from './FormulaStudioSliceAndGhostCard.vue'
import FormulaStudioTelemetry from './FormulaStudioTelemetry.vue'
import FormulaStudioPlaybackStrip from './FormulaStudioPlaybackStrip.vue'
import '../../styles/formula-studio.css'

const emit = defineEmits(['back'])
const lab = useLabStore()
const studio = useFormulaStudio(lab)

const intervals = ['5m', '15m', '1h', '4h', '1d']
const pairInput = ref('')
const activeInterval = computed(() => lab.activeInterval ?? lab.interval ?? '15m')
const activeSymbol = computed(() => lab.source?.symbol ?? lab.symbol ?? 'BTCUSDT')

watch(
  activeSymbol,
  (sym) => {
    if (sym) pairInput.value = String(sym).toUpperCase()
  },
  { immediate: true },
)

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.title = '三维战术推演沙盘 · Market Lab'
  }
})

function switchInterval(tf) {
  if (typeof lab.setIntradayInterval === 'function') lab.setIntradayInterval(tf)
  else if (typeof lab.setInterval === 'function') lab.setInterval(tf)
}

function switchPair(sym) {
  if (typeof lab.loadCustomCryptoPair === 'function') lab.loadCustomCryptoPair(sym, activeInterval.value)
  else if (typeof lab.loadSymbol === 'function') lab.loadSymbol(sym, activeInterval.value)
}

function onSelectPreset(event) {
  const sym = String(event.target.value || '')
    .trim()
    .toUpperCase()
  if (!sym) return
  pairInput.value = sym
  switchPair(sym)
}

function onSubmitPair() {
  const sym = pairInput.value.trim().toUpperCase()
  if (!sym) return
  switchPair(sym)
}

function onApplyAndReturn() {
  studio.commitBlueprint()
  emit('back')
}
</script>

<template>
  <main class="formula-studio" data-formula-studio>
    <header class="fs-header">
      <div class="fs-header-left">
        <button type="button" @click="emit('back')">← 返回工作台</button>
        <h1 class="fs-title">三维战术推演</h1>
        <span class="fs-badge" :class="{ 'is-live': lab.cryptoFeedState?.mode === 'live' }">
          {{ activeSymbol }} · {{ activeInterval }} ·
          {{ lab.cryptoFeedState?.mode === 'live' ? '实时' : '静态兜底' }}
        </span>
        <button type="button" class="fs-commit-btn" @click="studio.commitBlueprint">写回参数</button>
        <button type="button" class="fs-commit-btn is-primary" @click="onApplyAndReturn">应用到主图 K 线</button>
        <span v-if="studio.blueprintSyncBadge.value" class="fs-badge is-active" data-blueprint-synced>
          {{ studio.blueprintSyncBadge.value }}
        </span>
      </div>

      <div class="fs-header-controls">
        <div class="fs-tf-group" role="group" aria-label="沙盘周期切换">
          <button
            v-for="tf in intervals"
            :key="tf"
            type="button"
            :class="{ active: activeInterval === tf }"
            @click="switchInterval(tf)"
          >
            {{ tf }}
          </button>
        </div>

        <form class="fs-pair-form" @submit.prevent="onSubmitPair">
          <select
            v-if="lab.cryptoPresets?.length"
            aria-label="预设标的"
            :value="lab.cryptoPresets.some((p) => p.symbol === activeSymbol) ? activeSymbol : ''"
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
            @keydown.enter.prevent="onSubmitPair"
          />
          <button type="submit">切换</button>
        </form>

        <div class="fs-scene-group" role="group" aria-label="3D 战术场景切换">
          <button
            type="button"
            :class="{ active: studio.sceneId.value === 'tactical-ballistics' }"
            :aria-pressed="studio.sceneId.value === 'tactical-ballistics'"
            @click="studio.setSceneId('tactical-ballistics')"
          >
            阵地与弹道
          </button>
          <button
            type="button"
            :class="{ active: studio.sceneId.value === 'spacetime-surface' }"
            :aria-pressed="studio.sceneId.value === 'spacetime-surface'"
            @click="studio.setSceneId('spacetime-surface')"
          >
            净值与死区
          </button>
          <button
            type="button"
            :class="{ active: studio.sceneId.value === 'ou-barrier-wave' }"
            :aria-pressed="studio.sceneId.value === 'ou-barrier-wave'"
            @click="studio.setSceneId('ou-barrier-wave')"
          >
            OU 触壁波
          </button>
        </div>

        <div class="fs-mode-group" role="group" aria-label="曲面视图模式">
          <button
            type="button"
            :class="{ active: studio.surfaceMode.value === 'value' }"
            @click="studio.setSurfaceMode('value')"
          >
            净值/边际曲面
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

        <div class="fs-side-group" role="group" aria-label="方向与账本模式">
          <button
            type="button"
            :class="{ active: studio.sideMode.value === 'buy' }"
            @click="studio.setSideMode(studio.sideMode.value === 'buy' ? 'auto' : 'buy')"
          >
            做多镜像
          </button>
          <button
            type="button"
            :class="{ active: studio.sideMode.value === 'sell' }"
            @click="studio.setSideMode(studio.sideMode.value === 'sell' ? 'auto' : 'sell')"
          >
            做空镜像
          </button>
          <button
            type="button"
            :class="{ active: studio.ledgerMode.value === 'onchain-v3-hedged' }"
            @click="
              studio.setLedgerMode(studio.ledgerMode.value === 'cex-perp-mm' ? 'onchain-v3-hedged' : 'cex-perp-mm')
            "
          >
            {{ studio.ledgerMode.value === 'cex-perp-mm' ? 'CEX 永续账本' : '链上 V3 对冲' }}
          </button>
        </div>
      </div>
    </header>

    <div class="fs-workspace">
      <div class="fs-main-col">
        <FormulaStudioCanvas3D
          :surface3d="studio.surface3d.value"
          :playback-frames="studio.playback.value.frames"
          :active-bar-index="studio.activeBarIndex.value"
          :active-probe="studio.activeProbe.value"
          :pinned-coords="studio.pinnedCoords.value"
          :ghost-surface="studio.ghostSurface.value"
          :baseline="studio.baseline.value"
          :surface-mode="studio.surfaceMode.value"
          :surface-polarity="studio.surfacePolarity.value"
          :camera-projection="studio.cameraProjection.value"
          :camera-preset="studio.cameraPreset.value"
          :camera-reset-nonce="studio.cameraResetNonce.value"
          @hover-probe="studio.setHoverCoords"
          @gizmo-drag="studio.dragGizmo"
          @pin-probe="studio.togglePinCoords"
          @bar-click="studio.setPlaybackCursor"
          @set-preset="studio.setCameraPreset"
          @toggle-projection="studio.toggleCameraProjection"
          @reset-camera="studio.triggerCameraReset"
          @toggle-ghost="studio.toggleGhostLock"
          @clear-pin="studio.clearPin"
          @step-bar="studio.stepPlayback"
          @toggle-play="studio.togglePlaying"
        />

        <FormulaStudioSliceAndGhostCard
          :slices="studio.orthogonalSlices.value"
          :pinned-coords="studio.pinnedCoords.value"
          :ghost-locked="Boolean(studio.ghostSurface.value)"
          :ghost-comparison="studio.ghostComparison.value"
          :shock-presets="studio.shockPresets"
          :active-shock-id="studio.activeShockId.value"
          @clear-pin="studio.clearPin"
          @toggle-ghost="studio.toggleGhostLock"
          @select-shock="studio.applyShockPreset"
        />
      </div>

      <div class="fs-sidebar">
        <FormulaStudioPrdBar
          :prd-evaluations="studio.prdEvaluations.value"
          :active-prd="studio.activePrd.value"
          :active-formula-id="studio.activeFormulaId.value"
          :surface-polarity="studio.surfacePolarity.value"
          @select-formula="studio.setActiveFormula"
          @select-perspective="studio.setPerspective"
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
    </div>

    <FormulaStudioPlaybackStrip
      :active-frame="studio.activeFrame.value"
      :active-bar-index="studio.activeBarIndex.value"
      :total-bars="studio.playback.value.frames.length"
      :bookmarks="studio.bookmarks.value"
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
