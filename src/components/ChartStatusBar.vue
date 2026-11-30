<script setup>
import { computed, nextTick, ref } from 'vue'
import { getActivePinia } from 'pinia'
import { priceDecimals } from '../composables/useLabCursor.js'
import { useLabStore } from '../stores/labStore.js'
import ParamPopover from './ParamPopover.vue'

const props = defineProps({
  input: { type: Object, default: null },
})

const emit = defineEmits(['change'])
const lab = getActivePinia() ? useLabStore() : null

const openField = ref(null)
const popoverWrapper = ref(null)

function formatPrice(v) {
  if (!Number.isFinite(v)) return '—'
  const digits = priceDecimals(v)
  return new Intl.NumberFormat('zh-CN', {
    maximumFractionDigits: digits,
    minimumFractionDigits: v < 1 ? Math.min(digits, 4) : 0,
  }).format(v)
}

const activeInput = computed(() => props.input ?? lab?.input ?? {})
const yzVol = computed(() => {
  const m = lab?.market
  const v = m?.yangZhangAnnualVol ?? m?.annualVol
  return Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : '—'
})
const mrSummary = computed(() => {
  const fp = lab?.formulaPath?.at?.(-1)
  const mr = fp?.fieldStates?.formulaHorizonSessions?.context?.meanReversion
  if (!mr) return '—'
  if (!mr.isMeanReverting || !Number.isFinite(mr.kappaPAdj) || mr.kappaPAdj <= 0) {
    return mr.anchorCollapseDetected ? '锚点顺向坍塌' : '无有效回归'
  }
  const hl = Number.isFinite(mr.halfLifeBars) ? `${mr.halfLifeBars.toFixed(1)}b` : '—'
  return `κ_P ${mr.kappaPAdj.toFixed(3)} / HL_P ${hl}`
})

const FIELDS = [
  {
    id: 'entryPrice',
    label: 'P',
    title: '当前/模拟锚定价格 P（点击微调）',
    format: () => formatPrice(lab?.market?.markPrice ?? activeInput.value.entryPrice),
  },
  {
    id: 'costHalfLifeBars',
    label: 'h',
    title: '左截断无关 EWMA 半衰期 h（点击微调 4–120 bars）',
    format: () => `${Number.isFinite(activeInput.value.costHalfLifeBars) ? activeInput.value.costHalfLifeBars : 16}b`,
  },
  {
    id: 'iv',
    label: 'σ_YZ',
    title: 'Yang–Zhang 跳空极差年化波动率（点击覆盖场景 IV）',
    format: () =>
      yzVol.value !== '—'
        ? yzVol.value
        : Number.isFinite(activeInput.value.iv)
          ? `${(activeInput.value.iv * 100).toFixed(1)}%`
          : '—',
  },
  {
    id: 'deltaSlope',
    label: 'd',
    title: 'GetDelta 目标曲率斜率 d（点击微调）',
    format: () =>
      Number.isFinite(activeInput.value.deltaSlope) ? `${(activeInput.value.deltaSlope * 100).toFixed(0)}%` : '—',
  },
]

function open(field) {
  openField.value = field
  nextTick(() => {
    document.addEventListener('mousedown', onOutside)
  })
}

function close() {
  openField.value = null
  document.removeEventListener('mousedown', onOutside)
}

function onOutside(e) {
  if (popoverWrapper.value && !popoverWrapper.value.contains(e.target)) {
    close()
  }
}

function onConfirm(value) {
  if (props.input) emit('change', openField.value, value)
  else lab?.setInputField?.(openField.value, value)
  close()
}

const currentValue = computed(() => {
  if (!openField.value) return 0
  if (openField.value === 'iv') {
    return activeInput.value.iv > 0
      ? activeInput.value.iv
      : (lab?.market?.yangZhangAnnualVol ?? lab?.market?.annualVol ?? 0)
  }
  if (openField.value === 'entryPrice') {
    return activeInput.value.entryPrice > 0 ? activeInput.value.entryPrice : (lab?.market?.markPrice ?? 0)
  }
  if (openField.value === 'costHalfLifeBars') {
    return Number.isFinite(activeInput.value.costHalfLifeBars) ? activeInput.value.costHalfLifeBars : 16
  }
  return activeInput.value[openField.value] ?? 0
})
</script>

<template>
  <div class="chart-status-bar">
    <button
      v-for="f in FIELDS"
      :key="f.id"
      type="button"
      :class="['csb-chip', { open: openField === f.id }]"
      :title="f.title"
      @click="open(f.id)"
    >
      <span class="csb-label">{{ f.label }}</span>
      <strong>{{ f.format() }}</strong>
    </button>
    <span class="csb-chip" title="正交回归速率 κ_P 与价格主动半衰期 HL_P">
      <span class="csb-label">正交回归</span>
      <strong>{{ mrSummary }}</strong>
    </span>

    <div v-if="openField" ref="popoverWrapper" class="csb-popover-wrap">
      <ParamPopover :key="openField" :field="openField" :value="currentValue" @confirm="onConfirm" @cancel="close" />
    </div>
  </div>
</template>

<style>
.chart-status-bar {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--r-sm);
  background: var(--bg);
  border: 1px solid var(--line);
  z-index: 24;
  flex-shrink: 0;
}
.csb-chip {
  display: inline-flex;
  gap: 4px;
  align-items: baseline;
  min-height: 22px;
  padding: 2px 7px;
  border: 1px solid transparent;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--ink);
  font-size: 0.72rem;
}
.csb-chip:hover {
  background: var(--surface-hover);
  border-color: transparent;
}
.csb-chip.open {
  border-color: color-mix(in srgb, var(--green) 45%, transparent);
  background: var(--surface-active);
  color: var(--green);
}
.csb-label {
  color: var(--muted);
  font-size: 0.66rem;
  font-weight: 600;
}
.csb-chip strong {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.csb-popover-wrap {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 40;
}
@media (max-width: 1024px) {
  .csb-popover-wrap {
    right: auto;
    left: 0;
  }
}
</style>
