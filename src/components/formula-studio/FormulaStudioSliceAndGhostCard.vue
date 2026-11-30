<script setup>
import { computed } from 'vue'

const props = defineProps({
  slices: { type: Object, default: null },
  pinnedCoords: { type: Object, default: null },
  ghostLocked: { type: Boolean, default: false },
  ghostComparison: { type: Object, default: null },
  shockPresets: { type: Array, default: () => [] },
  activeShockId: { type: String, default: 'none' },
})

const emit = defineEmits(['clear-pin', 'toggle-ghost', 'select-shock'])

function buildSvgPolyline(items, xSelector) {
  if (!Array.isArray(items) || items.length < 2) return { path: '', zeroY: 26 }
  let minM = 0
  let maxM = 0
  for (const it of items) {
    if (it.metric < minM) minM = it.metric
    if (it.metric > maxM) maxM = it.metric
  }
  const span = Math.max(1e-6, maxM - minM)
  const w = 180
  const h = 52
  const pad = 4
  const zeroNorm = (0 - minM) / span
  const zeroY = h - pad - zeroNorm * (h - pad * 2)
  const pts = items.map((it, i) => {
    const x = pad + xSelector(it, i, items.length) * (w - pad * 2)
    const y = h - pad - ((it.metric - minM) / span) * (h - pad * 2)
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  return { path: pts.join(' '), zeroY: Math.max(pad, Math.min(h - pad, zeroY)) }
}

const priceSvg = computed(() =>
  buildSvgPolyline(props.slices?.priceSlice ?? [], (_, i, n) => (n > 1 ? i / (n - 1) : 0.5)),
)
const horizonSvg = computed(() =>
  buildSvgPolyline(props.slices?.horizonSlice ?? [], (_, i, n) => (n > 1 ? i / (n - 1) : 0.5)),
)

function fmtSigned(v, digits = 1, suffix = '') {
  if (!Number.isFinite(v)) return '—'
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}${suffix}`
}

function fmtPrice(v) {
  if (!Number.isFinite(v)) return '—'
  return v >= 1000 ? v.toFixed(0) : v.toFixed(2)
}
</script>

<template>
  <section class="fs-card fs-tactical-tools-card" aria-label="正交剖面、幽灵残影与风洞冲击">
    <div class="fs-card-head">
      <h2>正交截面 & 残影对比</h2>
      <div class="fs-inline-actions">
        <button
          type="button"
          class="fs-ghost-btn"
          :class="{ active: ghostLocked }"
          :aria-pressed="ghostLocked"
          @click="emit('toggle-ghost')"
        >
          {{ ghostLocked ? '已锁残影 (G)' : '锁定残影 (G)' }}
        </button>
        <button v-if="pinnedCoords" type="button" @click="emit('clear-pin')">解除锁钉 (Esc)</button>
      </div>
    </div>

    <div v-if="slices" class="fs-slice-grid">
      <div class="fs-slice-box">
        <div class="fs-slice-meta">
          <span>定周期 H*={{ slices.focusHorizonBars }}b 价格剖面</span>
          <strong v-if="slices.zeroCrossPrices?.length">平衡价 {{ fmtPrice(slices.zeroCrossPrices[0]) }}</strong>
          <strong v-else>{{ slices.focusMetric.toFixed(1) }} {{ slices.metricUnit }}</strong>
        </div>
        <svg viewBox="0 0 180 52" class="fs-slice-svg" aria-label="价格剖面曲线">
          <line x1="0" :y1="priceSvg.zeroY" x2="180" :y2="priceSvg.zeroY" class="fs-slice-zero" />
          <polyline v-if="priceSvg.path" :points="priceSvg.path" class="fs-slice-line" />
        </svg>
      </div>

      <div class="fs-slice-box">
        <div class="fs-slice-meta">
          <span>定价格 P*={{ fmtPrice(slices.focusPrice) }} 时间剖面</span>
          <strong>{{ pinnedCoords ? '已锁钉' : '随鼠标' }}</strong>
        </div>
        <svg viewBox="0 0 180 52" class="fs-slice-svg" aria-label="时间剖面曲线">
          <line x1="0" :y1="horizonSvg.zeroY" x2="180" :y2="horizonSvg.zeroY" class="fs-slice-zero" />
          <polyline v-if="horizonSvg.path" :points="horizonSvg.path" class="fs-slice-line is-time" />
        </svg>
      </div>
    </div>

    <div v-if="ghostLocked && ghostComparison" class="fs-ghost-delta" data-ghost-comparison>
      <span
        >Δ触盈率: <strong>{{ fmtSigned((ghostComparison.deltaWinProb ?? 0) * 100, 1, '%') }}</strong></span
      >
      <span
        >Δ期望净值: <strong>{{ fmtSigned(ghostComparison.deltaExpectedNetBps, 1, ' bps') }}</strong></span
      >
      <span
        >Δ仓位上限: <strong>{{ fmtSigned((ghostComparison.deltaRiskWeight ?? 0) * 100, 1, '%') }}</strong></span
      >
      <span
        >Δ带宽: <strong>{{ fmtSigned((ghostComparison.deltaBandWidthPct ?? 0) * 100, 2, '%') }}</strong></span
      >
    </div>

    <div class="fs-shock-bar" role="group" aria-label="风洞冲击预设">
      <span class="fs-shock-label">风洞冲击：</span>
      <button
        v-for="preset in shockPresets"
        :key="preset.id"
        type="button"
        class="fs-shock-btn"
        :class="{ active: activeShockId === preset.id }"
        :title="preset.summary"
        @click="emit('select-shock', preset.id)"
      >
        {{ preset.label }}
      </button>
    </div>
  </section>
</template>
