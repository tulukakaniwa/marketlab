<script setup>
import { computed } from 'vue'
import ChartStrategyHud from './ChartStrategyHud.vue'

const props = defineProps({
  strategyId: { type: String, default: 'off' },
  catalog: { type: Array, default: () => [] },
  strategy: { type: Object, default: null },
  intradayHud: { type: Object, default: null },
  isIntraday: { type: Boolean, default: false },
  ready: { type: Boolean, default: true },
})

const emit = defineEmits(['select', 'open-rotation'])

const visibleCatalog = computed(() =>
  props.catalog.filter((item) => {
    if (!item.scope || item.scope === 'all') return true
    return props.isIntraday ? item.scope === 'intraday' : item.scope === 'daily'
  }),
)
</script>

<template>
  <div v-if="visibleCatalog.length" class="chart-strategy-bar" role="region" aria-label="图表盈利策略控制台">
    <div class="csb-modes">
      <span class="csb-title">算法策略</span>
      <button
        v-for="item in visibleCatalog"
        :key="item.id"
        type="button"
        class="csb-mode-btn"
        :class="{ active: strategyId === item.id }"
        :aria-pressed="strategyId === item.id ? 'true' : 'false'"
        :disabled="!ready"
        :title="item.role"
        @click="emit('select', item.id)"
      >
        {{ item.shortLabel }}
      </button>
      <button
        type="button"
        class="csb-rotation-btn"
        title="打开跨市场多标的闲置资金轮动引擎（下尾 Woodbury 降权 + 条件期望 √P 限价梯队）"
        @click="emit('open-rotation')"
      >
        多标的轮动
      </button>
    </div>

    <ChartStrategyHud v-if="strategy?.active && strategy.summary" :strategy="strategy" :intraday-hud="intradayHud" />
  </div>
</template>

<style>
.chart-strategy-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 12px;
  padding: 4px 10px;
  border-top: 1px solid var(--line);
  background: var(--surface-alt);
}
.csb-modes {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-wrap: wrap;
}
.csb-title {
  color: var(--muted);
  font-size: 0.68rem;
  font-weight: 700;
  margin-right: 3px;
}
.csb-mode-btn {
  min-height: 22px;
  padding: 2px 8px;
  border: 1px solid transparent;
  border-radius: var(--r-xs);
  background: transparent;
  color: var(--muted);
  font-size: 0.71rem;
  font-weight: 600;
  white-space: nowrap;
}
.csb-mode-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--ink);
}
.csb-mode-btn.active {
  border-color: color-mix(in srgb, var(--green) 46%, transparent);
  background: var(--green-dim);
  color: var(--green);
}
.csb-rotation-btn {
  min-height: 22px;
  margin-left: 4px;
  padding: 2px 8px;
  border: 1px solid color-mix(in srgb, var(--blue) 45%, transparent);
  border-radius: var(--r-xs);
  background: var(--blue-dim);
  color: var(--blue);
  font-size: 0.7rem;
  font-weight: 700;
  white-space: nowrap;
}
.csb-rotation-btn:hover {
  filter: brightness(1.12);
}
.csb-telemetry {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px 10px;
  font-size: 0.7rem;
}
.csb-strat-tag {
  padding: 1px 6px;
  border-radius: var(--r-xs);
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--ink);
  font-size: 0.66rem;
  font-weight: 700;
}
.csb-stat {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}
.csb-stat b {
  color: var(--muted);
  font-size: 0.64rem;
  font-weight: 600;
}
.csb-stat strong {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  color: var(--ink);
}
.csb-stat strong.green {
  color: var(--green);
}
.csb-stat strong.red {
  color: var(--red);
}
.csb-hud-chip,
.csb-provenance {
  padding: 1px 6px;
  border-radius: var(--r-xs);
  border: 1px solid var(--line);
  background: var(--bg);
  color: var(--muted);
  font-family: var(--mono);
  font-size: 0.64rem;
  white-space: nowrap;
}
.csb-hud-chip.is-accent {
  color: var(--green);
  border-color: color-mix(in srgb, var(--green) 42%, transparent);
  background: var(--green-dim);
}
.csb-live-pill {
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--bg);
  color: var(--muted);
  font-family: var(--mono);
  font-size: 0.65rem;
  font-variant-numeric: tabular-nums;
}
.csb-live-pill.is-open {
  border-color: color-mix(in srgb, var(--green) 42%, transparent);
  background: var(--green-dim);
  color: var(--green);
}
.csb-live-pill.is-signal {
  border-color: color-mix(in srgb, var(--blue) 45%, transparent);
  background: var(--blue-dim);
  color: var(--blue);
}
</style>
