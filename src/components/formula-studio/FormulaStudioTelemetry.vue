<script setup>
import { computed } from 'vue'

const props = defineProps({
  baseline: { type: Object, default: null },
  surface3d: { type: Object, default: null },
  activeProbe: { type: Object, default: null },
  woodbury: { type: Object, default: null },
  tuning: { type: Object, required: true },
})

const emit = defineEmits(['set-tuning', 'reset-tuning'])

const displayBandLow = computed(() => props.activeProbe?.bandLow ?? props.baseline?.bandLower ?? null)
const displayBandHigh = computed(() => props.activeProbe?.bandHigh ?? props.baseline?.bandUpper ?? null)
const displayValue = computed(() => props.activeProbe?.value ?? props.baseline?.valueAtMark ?? null)
const displayCurvature = computed(() => props.activeProbe?.curvature ?? props.baseline?.curvatureAtMark ?? null)
const displayPrice = computed(() => props.activeProbe?.price ?? props.baseline?.markPrice ?? null)
const displayHorizon = computed(() => props.activeProbe?.horizonBars ?? props.baseline?.horizonBars ?? null)

function fmtNum(v, digits = 2) {
  return Number.isFinite(v) ? v.toFixed(digits) : '—'
}

function fmtCurv(v) {
  if (!Number.isFinite(v)) return '—'
  if (v === 0) return '0.000000'
  return Math.abs(v) < 1e-3 ? v.toExponential(3) : v.toFixed(6)
}

function fmtPct(v, digits = 2) {
  return Number.isFinite(v) ? `${(v * 100).toFixed(digits)}%` : '—'
}
</script>

<template>
  <aside class="fs-telemetry" aria-label="曲面探针与参数微调">
    <section class="fs-card">
      <div class="fs-card-head">
        <h2>阵地读数 · 即时探针</h2>
        <span class="fs-badge"> P={{ fmtNum(displayPrice, 2) }} · H={{ displayHorizon ?? '—' }} bars </span>
      </div>
      <div class="fs-kv-grid">
        <div class="fs-kv">
          <span>止损墙 / 止盈墙</span>
          <strong>{{ fmtNum(baseline?.stopPrice, 2) }} / {{ fmtNum(baseline?.targetPrice, 2) }}</strong>
        </div>
        <div class="fs-kv">
          <span>平衡价 / 期望净值</span>
          <strong>{{ fmtNum(baseline?.breakevenPrice, 2) }} / {{ fmtNum(baseline?.expectedNetBps, 1) }} bps</strong>
        </div>
        <div class="fs-kv">
          <span>GetDelta 指数区间</span>
          <strong>{{ fmtNum(displayBandLow, 2) }} ~ {{ fmtNum(displayBandHigh, 2) }}</strong>
        </div>
        <div class="fs-kv">
          <span>V(P) 净值 / V''(P) 凸性</span>
          <strong>{{ fmtNum(displayValue, 2) }} / {{ fmtCurv(displayCurvature) }}</strong>
        </div>
      </div>
    </section>

    <section class="fs-card">
      <div class="fs-card-head">
        <h2>参数微调（支持 3D 拖拽反算）</h2>
        <button type="button" class="fs-reset-btn" @click="emit('reset-tuning')">重置参数</button>
      </div>
      <div class="fs-sliders">
        <label class="fs-slider-row">
          <span>IV 微调 (Δσ)</span>
          <input
            type="range"
            min="-0.5"
            max="1.5"
            step="0.05"
            :value="tuning.ivDelta"
            @input="emit('set-tuning', 'ivDelta', $event.target.value)"
          />
          <code>{{ tuning.ivDelta >= 0 ? '+' : '' }}{{ tuning.ivDelta.toFixed(2) }}</code>
        </label>
        <label class="fs-slider-row">
          <span>斜率微调 (Δd)</span>
          <input
            type="range"
            min="-0.5"
            max="0.5"
            step="0.05"
            :value="tuning.slopeDelta"
            @input="emit('set-tuning', 'slopeDelta', $event.target.value)"
          />
          <code>{{ tuning.slopeDelta >= 0 ? '+' : '' }}{{ tuning.slopeDelta.toFixed(2) }}</code>
        </label>
        <label class="fs-slider-row">
          <span>周期微调 (ΔH)</span>
          <input
            type="range"
            min="-12"
            max="48"
            step="1"
            :value="tuning.horizonDelta"
            @input="emit('set-tuning', 'horizonDelta', $event.target.value)"
          />
          <code>{{ tuning.horizonDelta >= 0 ? '+' : '' }}{{ tuning.horizonDelta }}</code>
        </label>
        <label class="fs-slider-row">
          <span>目标分位 (q)</span>
          <input
            type="range"
            min="0.2"
            max="0.99"
            step="0.01"
            :value="tuning.targetQuantile"
            @input="emit('set-tuning', 'targetQuantile', $event.target.value)"
          />
          <code>{{ tuning.targetQuantile.toFixed(2) }}</code>
        </label>
        <label class="fs-slider-row">
          <span>套利摩擦 (f_arb)</span>
          <input
            type="range"
            min="0"
            max="0.01"
            step="0.0005"
            :value="tuning.arbFriction"
            @input="emit('set-tuning', 'arbFriction', $event.target.value)"
          />
          <code>{{ (tuning.arbFriction * 100).toFixed(2) }}%</code>
        </label>
        <label class="fs-slider-row">
          <span>再平衡成本 (c)</span>
          <input
            type="range"
            min="0"
            max="0.01"
            step="0.0005"
            :value="tuning.rebalanceCost"
            @input="emit('set-tuning', 'rebalanceCost', $event.target.value)"
          />
          <code>{{ (tuning.rebalanceCost * 100).toFixed(2) }}%</code>
        </label>
      </div>
    </section>

    <section class="fs-card">
      <div class="fs-card-head">
        <h3>统计门禁 & 下尾 Woodbury 分解</h3>
        <span class="fs-badge">
          {{ woodbury?.status === 'ready' ? `M=${woodbury.assetCount} · k=${woodbury.rank}` : '单标的基线' }}
        </span>
      </div>
      <div class="fs-kv-grid">
        <div class="fs-kv">
          <span>波数 ω / σ_YZ</span>
          <strong
            >{{ fmtNum(baseline?.wave, 3) }} /
            {{ fmtPct(baseline?.yangZhangAnnualVol ?? baseline?.annualVol, 1) }}</strong
          >
        </div>
        <div class="fs-kv">
          <span>正交 κ_P / OU u(P)</span>
          <strong>{{ fmtNum(baseline?.kappaPAdj, 3) }} / {{ fmtPct(baseline?.uTargetProb, 1) }}</strong>
        </div>
        <div class="fs-kv">
          <span>尾部压力帧 / 降权标的</span>
          <strong
            >{{ woodbury?.crashFrameCount ?? 0 }} 帧 / {{ woodbury?.penaltyAppliedSymbols?.length ?? 0 }} 标的</strong
          >
        </div>
        <div class="fs-kv">
          <span>有效分散度 (Woodbury)</span>
          <strong>{{ fmtNum(woodbury?.effectiveDiversificationRatio, 2) }}x</strong>
        </div>
      </div>
    </section>
  </aside>
</template>
