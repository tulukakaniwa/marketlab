<script setup>
import { computed } from 'vue'
import { priceDecimals } from '../composables/useLabCursor.js'

const props = defineProps({
  strategy: { type: Object, required: true },
  intradayHud: { type: Object, default: null },
})

const diag = computed(() => props.strategy?.diagnostics ?? {})
const horizonBars = computed(() => diag.value?.horizonBars ?? props.intradayHud?.horizonBars ?? null)
const netCarryBps = computed(() =>
  Number.isFinite(diag.value?.netCarryPerBar) ? (diag.value.netCarryPerBar * 10000).toFixed(2) : null,
)
const bleedBps = computed(() =>
  Number.isFinite(diag.value?.curvatureBleedPerBar) ? (diag.value.curvatureBleedPerBar * 10000).toFixed(2) : null,
)
const carryRatio = computed(() =>
  Number.isFinite(diag.value?.carryToBleedRatio) ? diag.value.carryToBleedRatio.toFixed(2) : null,
)
const firstPassagePct = computed(() =>
  Number.isFinite(props.intradayHud?.firstPassageProb)
    ? `${(props.intradayHud.firstPassageProb * 100).toFixed(1)}%`
    : '—',
)
const rungsSummary = computed(() => {
  const rungs = diag.value?.rungs?.length ? diag.value.rungs : (props.intradayHud?.rungs ?? [])
  if (!rungs.length) return '—'
  return rungs
    .slice(0, 3)
    .map((r) => formatPrice(r.limitPrice ?? r.price))
    .join('/')
})

function pct(value, digits = 1) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(digits)}%` : '—'
}
function signedPct(value, digits = 1) {
  return Number.isFinite(value) ? `${value > 0 ? '+' : ''}${(value * 100).toFixed(digits)}%` : '—'
}
function pf(value) {
  if (value === Infinity) return '∞'
  return Number.isFinite(value) ? value.toFixed(2) : '—'
}
function formatPrice(value) {
  if (!Number.isFinite(value)) return '—'
  const digits = priceDecimals(value)
  return new Intl.NumberFormat('zh-CN', {
    maximumFractionDigits: digits,
    minimumFractionDigits: value < 1 ? Math.min(digits, 4) : 0,
  }).format(value)
}
</script>

<template>
  <div class="csb-telemetry">
    <span class="csb-strat-tag">{{ strategy.shortLabel || strategy.strategyId }}</span>
    <span class="csb-stat">
      <b>笔数</b><strong>{{ strategy.summary.closedCount }}</strong>
    </span>
    <span class="csb-stat">
      <b>胜率</b><strong>{{ pct(strategy.summary.winRate, 0) }}</strong>
    </span>
    <span class="csb-stat">
      <b>累计净值</b>
      <strong :class="strategy.summary.totalNetReturn >= 0 ? 'green' : 'red'">
        {{ signedPct(strategy.summary.totalNetReturn) }}
      </strong>
    </span>
    <span class="csb-stat">
      <b>盈亏比</b><strong>{{ pf(strategy.summary.profitFactor) }}</strong>
    </span>
    <span class="csb-stat">
      <b>最大回撤</b><strong class="red">{{ pct(strategy.summary.maxDrawdown) }}</strong>
    </span>

    <span v-if="horizonBars" class="csb-hud-chip">H_bars {{ horizonBars }}</span>

    <template v-if="strategy.strategyId === 'intraday-pin-sniper'">
      <span class="csb-hud-chip">√P {{ rungsSummary }}</span>
      <span class="csb-hud-chip">FirstPassage {{ firstPassagePct }}</span>
      <span v-if="diag.resonance?.hasResonance" class="csb-hud-chip is-accent">
        共振 ×{{ (diag.resonance.oddsBoost ?? 1).toFixed(2) }}
      </span>
    </template>

    <template v-else-if="strategy.strategyId === 'session-squeeze-breakout'">
      <span class="csb-hud-chip">
        同槽IV分位 {{ Number.isFinite(diag.slotImpliedVolQuantile) ? pct(diag.slotImpliedVolQuantile, 0) : '≤25%门禁' }}
      </span>
      <span class="csb-hud-chip">
        Ṽ
        {{
          Number.isFinite(diag.slotVolumeRatio)
            ? diag.slotVolumeRatio.toFixed(2)
            : Number.isFinite(intradayHud?.slotVolumeRatio)
              ? intradayHud.slotVolumeRatio.toFixed(2)
              : '—'
        }}
      </span>
      <span class="csb-hud-chip">右尾跟踪 costLow</span>
    </template>

    <template v-else-if="strategy.strategyId === 'intraday-lp-hybrid'">
      <span class="csb-hud-chip">状态 {{ diag.mode || 'flat' }}</span>
      <span class="csb-hud-chip">
        netCarry {{ netCarryBps ?? '0.00' }}bp vs Curvature流血 {{ bleedBps ?? '—' }}bp
        <template v-if="carryRatio">({{ carryRatio }}× / 1.15×)</template>
      </span>
      <span class="csb-hud-chip">FirstPassage {{ firstPassagePct }}</span>
    </template>

    <span v-if="strategy.activePosition" class="csb-live-pill is-open">
      持仓 {{ strategy.activePosition.legLabel }} · 防守 {{ formatPrice(strategy.activePosition.stopPrice) }} → 目标
      {{ strategy.activePosition.targetPrice ? formatPrice(strategy.activePosition.targetPrice) : '趋势跟踪' }} ({{
        signedPct(strategy.activePosition.unrealizedNetReturn)
      }})
    </span>
    <span v-else-if="strategy.latestSignal" class="csb-live-pill is-signal">
      当前信号 {{ strategy.latestSignal.legLabel }} · 次根开盘执行
    </span>
    <span v-else class="csb-live-pill">空仓等待门禁</span>

    <span class="csb-provenance">{{ strategy.claimClass || 'scenario-proxy' }} · research-only</span>
  </div>
</template>
