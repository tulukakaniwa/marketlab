<script setup>
const props = defineProps({
  overlays: { type: Object, required: true },
  ready: { type: Boolean, default: true },
  chipAvailable: { type: Boolean, default: true },
  chipSource: { type: String, default: '成交量按价格分布代理' },
})

const emit = defineEmits(['set-overlay', 'open-settings'])

const intradayTools = [
  { key: 'costBand', label: '成本锚 N_eff', title: '左截断无关 Kish N_eff 成交量加权成本锚与带宽（核心公式）' },
  { key: 'sessionVwap', label: 'UTC 00:00 VWAP', title: 'UTC 00:00 重置 Session VWAP 与 ±1σ 轨道（研究代理）' },
  { key: 'funding8hVwap', label: '8h 资金费率锚', title: '00/08/16 UTC 8h 资金费率周期重置 VWAP（研究代理）' },
  { key: 'volBand', label: 'GetDelta 价格带', title: '全域无奇点指数律 GetDelta 多空双侧带（核心公式）' },
  {
    key: 'makerLadder',
    label: '√P 限价梯队',
    title: '√P 等曲率条件期望优化限价梯队（支持做多/做空双侧，负期望深档自动归零）',
  },
  {
    key: 'resonanceOverlay',
    label: 'LP/Gamma 共振',
    title: 'GetDelta 与链上厚墙 / 期权 Gamma 支撑阻力共振区（研究代理）',
  },
]

function toggle(key, available = true) {
  if (!props.ready || !available || !Object.hasOwn(props.overlays, key)) return
  emit('set-overlay', key, !props.overlays[key])
}
</script>

<template>
  <div class="chart-display-tools" role="toolbar" aria-label="图表显示工具">
    <span class="chart-display-tools-label">图层</span>
    <button
      type="button"
      :class="{ active: overlays.volume !== false }"
      :aria-pressed="overlays.volume !== false"
      :disabled="!ready"
      title="成交量副图"
      @click="toggle('volume')"
    >
      成交量
    </button>
    <button
      type="button"
      class="chart-chip-tool"
      :class="{ active: overlays.stockChipProfile !== false }"
      :aria-pressed="overlays.stockChipProfile !== false"
      :disabled="!ready || !chipAvailable"
      :title="chipAvailable ? chipSource : '筹码分布仅在桌面宽度显示'"
      @click="toggle('stockChipProfile', chipAvailable)"
    >
      筹码
    </button>
    <button
      type="button"
      :class="{ active: overlays.impactReferenceMap !== false }"
      :aria-pressed="overlays.impactReferenceMap !== false"
      :disabled="!ready"
      title="LP 区间与期权 OI 研究价位"
      @click="toggle('impactReferenceMap')"
    >
      研究价位
    </button>

    <i class="cdt-sep" aria-hidden="true" />

    <button
      v-for="tool in intradayTools"
      :key="tool.key"
      type="button"
      :class="{ active: overlays[tool.key] !== false }"
      :aria-pressed="overlays[tool.key] !== false"
      :disabled="!ready"
      :title="tool.title"
      @click="toggle(tool.key)"
    >
      {{ tool.label }}
    </button>
    <i class="cdt-sep" aria-hidden="true" />
    <button
      type="button"
      class="cdt-settings-btn"
      :disabled="!ready"
      title="打开主图量化轨道参数与线型设置（h / d / 多空侧 / 线宽 / 横线跨度）"
      @click="emit('open-settings')"
    >
      轨道调参
    </button>
    <span class="chart-scale-badge" title="主图价格轴使用对数坐标">主图 Log</span>
  </div>
</template>

<style>
.chart-display-tools {
  flex: 1 1 auto;
  display: flex;
  gap: 3px;
  align-items: center;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;
}
.chart-display-tools::-webkit-scrollbar {
  display: none;
}
.chart-display-tools-label {
  color: var(--muted);
  font-size: 0.68rem;
  font-weight: 600;
  margin-right: 2px;
  flex-shrink: 0;
}
.cdt-sep {
  width: 1px;
  height: 14px;
  background: var(--line-strong);
  margin: 0 3px;
  flex-shrink: 0;
}
.cdt-settings-btn {
  border-color: var(--line-strong) !important;
  color: var(--ink) !important;
}
.chart-display-tools button,
.chart-scale-badge {
  min-height: 24px;
  padding: 2px 8px;
  border: 1px solid transparent;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--muted);
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}
.chart-display-tools button:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--ink);
  border-color: transparent;
}
.chart-display-tools button.active {
  border-color: color-mix(in srgb, var(--green) 42%, transparent);
  background: var(--green-dim);
  color: var(--green);
}
.chart-scale-badge {
  display: inline-flex;
  align-items: center;
  border-color: var(--line);
  font-family: var(--mono);
  font-size: 0.66rem;
  color: var(--muted);
}
</style>
