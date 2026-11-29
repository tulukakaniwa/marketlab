<script setup>
import { ref, watch } from 'vue'
import { RefreshCw } from 'lucide-vue-next'

const props = defineProps({
  activeInterval: { type: String, default: '15m' },
  intervals: { type: Array, default: () => ['5m', '15m', '1h', '4h', '1d'] },
  presets: { type: Array, default: () => [] },
  activeSymbol: { type: String, default: 'BTCUSDT' },
  feedState: { type: Object, default: () => ({}) },
  utcSession: { type: Object, default: null },
  autoPoll: { type: Boolean, default: false },
  pollMs: { type: Number, default: 15000 },
  loading: { type: Boolean, default: false },
})

const emit = defineEmits(['set-interval', 'load-pair', 'refresh', 'toggle-auto-poll', 'set-poll-ms'])

const pairInput = ref('')
const pairInputEl = ref(null)

watch(
  () => props.activeSymbol,
  (sym) => {
    const upper = String(sym ?? '')
      .trim()
      .toUpperCase()
    if (!upper.endsWith('USDT')) return
    if (typeof document !== 'undefined' && pairInputEl.value && document.activeElement === pairInputEl.value) {
      return
    }
    pairInput.value = upper
  },
  { immediate: true },
)

function submitPair() {
  const clean = pairInput.value.trim().toUpperCase()
  if (!clean) return
  emit('load-pair', clean)
}

function selectPreset(event) {
  const sym = String(event.target.value || '')
    .trim()
    .toUpperCase()
  if (!sym) return
  pairInput.value = sym
  emit('load-pair', sym)
}

function formatFunding(rate) {
  if (!Number.isFinite(rate)) return null
  return `${rate >= 0 ? '+' : ''}${(rate * 100).toFixed(3)}%`
}
</script>

<template>
  <div class="tb-crypto-bar">
    <div class="tb-tf-group" role="group" aria-label="行情周期切换">
      <button
        v-for="tf in intervals"
        :key="tf"
        type="button"
        class="tb-tf-btn"
        :class="{ active: activeInterval === tf }"
        :aria-pressed="activeInterval === tf ? 'true' : 'false'"
        @click="emit('set-interval', tf)"
      >
        {{ tf }}
      </button>
    </div>

    <form class="tb-pair-form" @submit.prevent="submitPair">
      <select
        v-if="presets.length"
        class="tb-pair-select"
        aria-label="币圈预设标的"
        :value="presets.some((p) => p.symbol === activeSymbol) ? activeSymbol : ''"
        @change="selectPreset"
      >
        <option value="" disabled>预设币对</option>
        <option v-for="p in presets" :key="p.symbol" :value="p.symbol">{{ p.symbol }}</option>
      </select>
      <input
        ref="pairInputEl"
        v-model="pairInput"
        class="tb-pair-input"
        type="text"
        placeholder="输入 USDT 交易对"
        aria-label="自定义 USDT 交易对"
        @keydown.enter.prevent="submitPair"
      />
      <button type="submit" class="tb-pair-go" :disabled="loading">切换</button>
    </form>

    <span
      class="tb-source-badge"
      :class="{
        'is-live': feedState?.mode === 'live',
        'is-fallback': feedState?.mode === 'fallback',
      }"
      :title="feedState?.fallbackReason || feedState?.spotSource || '数据来源'"
    >
      {{
        feedState?.mode === 'live'
          ? '实时 · Binance'
          : feedState?.mode === 'fallback'
            ? '离线兜底 · 静态样本'
            : '静态样本'
      }}
      <template v-if="formatFunding(feedState?.fundingRate)">
        · 费率 {{ formatFunding(feedState.fundingRate) }}
      </template>
    </span>

    <span v-if="utcSession?.badgeLabel" class="tb-session-badge" title="当前 UTC 交易时段">
      {{ utcSession.badgeLabel }}
    </span>

    <button
      type="button"
      class="tb-ctrl-btn"
      aria-label="刷新"
      title="手动刷新行情"
      :disabled="loading"
      @click="emit('refresh')"
    >
      <RefreshCw :size="12" :class="{ 'tb-spin': loading }" />
      <span>刷新</span>
    </button>

    <button
      type="button"
      class="tb-ctrl-btn"
      :class="{ active: autoPoll }"
      :aria-pressed="autoPoll ? 'true' : 'false'"
      title="开关自动轮询刷新"
      @click="emit('toggle-auto-poll')"
    >
      自动轮询
    </button>

    <select
      class="tb-poll-select"
      aria-label="自动轮询间隔"
      :value="pollMs"
      @change="emit('set-poll-ms', Number($event.target.value))"
    >
      <option :value="5000">5s</option>
      <option :value="15000">15s</option>
      <option :value="30000">30s</option>
      <option :value="60000">60s</option>
    </select>
  </div>
</template>
