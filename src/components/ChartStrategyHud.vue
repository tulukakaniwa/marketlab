<script setup>
import { computed } from 'vue'
import { priceDecimals } from '../composables/useLabCursor.js'

const props = defineProps({
  strategy: { type: Object, required: true },
  intradayHud: { type: Object, default: null },
})

const diag = computed(() => props.strategy?.diagnostics ?? {})
const horizonBars = computed(() => diag.value?.horizonBars ?? props.intradayHud?.horizonBars ?? null)
const sideRaw = computed(
  () =>
    props.strategy?.activePosition?.side ??
    props.strategy?.latestSignal?.side ??
    diag.value?.side ??
    props.intradayHud?.side ??
    null,
)
const sideBadge = computed(() => {
  if (sideRaw.value === 'sell' || sideRaw.value === 'short') return { text: '做空 SHORT', cls: 'is-short' }
  if (sideRaw.value === 'buy' || sideRaw.value === 'long') return { text: '做多 LONG', cls: 'is-long' }
  return { text: '做多 / 做空镜像', cls: 'is-neutral' }
})
const yzVolPct = computed(() => pct(diag.value?.yangZhangAnnualVol ?? props.intradayHud?.yangZhangAnnualVol, 1))
const kappaLabel = computed(() => {
  const k = diag.value?.kappaPAdj ?? props.intradayHud?.kappaPAdj
  return Number.isFinite(k) ? k.toFixed(3) : '—'
})
const hlLabel = computed(() => {
  const hl = diag.value?.halfLifeBars ?? props.intradayHud?.halfLifeBars
  return Number.isFinite(hl) ? `${hl.toFixed(1)}b` : '—'
})
const ledgerMode = computed(
  () => diag.value?.dualLedger?.ledgerMode ?? diag.value?.ledgerMode ?? props.intradayHud?.ledgerMode ?? 'cex-perp-mm',
)
const netCarryBps = computed(() => {
  const v = diag.value?.netCarryPerBar ?? props.intradayHud?.netCarryPerBar
  return Number.isFinite(v) ? (v * 10000).toFixed(2) : null
})
const bleedBps = computed(() => {
  const v = diag.value?.curvatureBleedPerBar ?? props.intradayHud?.curvatureBleedPerBar
  return Number.isFinite(v) ? (v * 10000).toFixed(2) : null
})
const carryRatio = computed(() =>
  Number.isFinite(diag.value?.carryToBleedRatio) ? diag.value.carryToBleedRatio.toFixed(2) : null,
)
const ouTargetProbPct = computed(() => {
  const p = diag.value?.ouTargetProb ?? props.intradayHud?.ouTargetProb
  return Number.isFinite(p) ? `${(p * 100).toFixed(1)}%` : '—'
})
const ouExpectedBarsLabel = computed(() => {
  const b = diag.value?.ouExpectedBars ?? props.intradayHud?.ouExpectedBars
  return Number.isFinite(b) ? `${b.toFixed(1)}b` : '—'
})
const activeRungs = computed(() => (diag.value?.rungs?.length ? diag.value.rungs : (props.intradayHud?.rungs ?? [])))
const rungsSummary = computed(() => {
  if (!activeRungs.value.length) return '—'
  return activeRungs.value
    .slice(0, 3)
    .map((r) => formatPrice(r.limitPrice ?? r.price))
    .join('/')
})
const weightsLabel = computed(() => {
  if (activeRungs.value.length) {
    return activeRungs.value
      .slice(0, 3)
      .map((r, i) => `w_${i + 1}* ${Number.isFinite(r.weight) ? `${(r.weight * 100).toFixed(0)}%` : '0%'}`)
      .join(' / ')
  }
  const weights = props.intradayHud?.weights ?? []
  if (weights.length) {
    return weights
      .slice(0, 3)
      .map((w, i) => `w_${i + 1}* ${Number.isFinite(w) ? `${(w * 100).toFixed(0)}%` : '0%'}`)
      .join(' / ')
  }
  return 'w* —'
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
function signedBps(value) {
  return Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(1)}bp` : '—'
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
    <span class="csb-side-badge" data-side-badge :class="sideBadge.cls">{{ sideBadge.text }}</span>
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
    <span v-if="Number.isFinite(strategy.summary.expectancyBps)" class="csb-stat">
      <b>单笔期望</b>
      <strong :class="strategy.summary.expectancyBps >= 0 ? 'green' : 'red'">
        {{ signedBps(strategy.summary.expectancyBps) }}
      </strong>
    </span>
    <span v-if="Number.isFinite(strategy.summary.oosNetReturn)" class="csb-stat">
      <b>样本外(后50%)</b>
      <strong :class="strategy.summary.oosNetReturn >= 0 ? 'green' : 'red'">
        {{ signedPct(strategy.summary.oosNetReturn) }}
      </strong>
    </span>
    <span class="csb-stat">
      <b>最大回撤</b><strong class="red">{{ pct(strategy.summary.maxDrawdown) }}</strong>
    </span>

    <span v-if="horizonBars" class="csb-hud-chip">H_bars {{ horizonBars }}</span>
    <span class="csb-hud-chip">σ_YZ {{ yzVolPct }}</span>
    <span class="csb-hud-chip">κ_P {{ kappaLabel }} / HL_P {{ hlLabel }}</span>
    <span class="csb-hud-chip">{{ ledgerMode }}</span>
    <span class="csb-hud-chip">OU u(P) {{ ouTargetProbPct }} · E[τ] {{ ouExpectedBarsLabel }}</span>

    <template v-if="strategy.strategyId === 'intraday-pin-sniper'">
      <span class="csb-hud-chip">√P {{ rungsSummary }}</span>
      <span class="csb-hud-chip">{{ weightsLabel }}</span>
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
      <span class="csb-hud-chip">策略尾随 costLow/costHigh</span>
    </template>

    <template v-else-if="strategy.strategyId === 'intraday-lp-hybrid'">
      <span class="csb-hud-chip">状态 {{ diag.mode || 'flat' }}</span>
      <span class="csb-hud-chip">
        netCarry {{ netCarryBps ?? '0.00' }}bp vs 精确Bregman流血 {{ bleedBps ?? '—' }}bp
        <template v-if="carryRatio">({{ carryRatio }}×)</template>
      </span>
      <span class="csb-hud-chip">{{ weightsLabel }}</span>
    </template>

    <span v-if="strategy.activePosition" class="csb-live-pill is-open">
      持仓 {{ strategy.activePosition.legLabel }} · 防守 {{ formatPrice(strategy.activePosition.stopPrice) }} → 目标
      {{ strategy.activePosition.targetPrice ? formatPrice(strategy.activePosition.targetPrice) : '策略尾随' }} ({{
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
