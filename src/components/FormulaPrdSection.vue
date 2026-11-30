<script setup>
import { computed, ref, watch } from 'vue'

const FORMULA_TO_PRD_ID = {
  cost: 'invariant-market-state',
  volatility: 'invariant-market-state',
  'delta-band': 'exponential-delta-bands',
  'risk-surface': 'exact-convexity-bleed',
  'net-lp-efficiency': 'exact-convexity-bleed',
  'gamma-pnl': 'exact-convexity-bleed',
  'mean-reversion': 'orthogonal-mean-reversion',
  'dynamic-holding-state': 'ou-barrier-passage',
  'order-plan': 'conditional-ladder-weights',
  funding: 'dual-physical-ledger',
  'net-carry': 'dual-physical-ledger',
  portfolio: 'tail-aware-woodbury',
}

const props = defineProps({
  formulaPrds: { type: Array, default: () => [] },
  activeFormulaId: { type: String, default: '' },
})

const emit = defineEmits(['set-perspective'])
const selectedPrdId = ref('')
watch(
  () => props.activeFormulaId,
  () => {
    selectedPrdId.value = ''
  },
)
const activePrd = computed(() => {
  if (!props.formulaPrds?.length) return null
  const preferredId = selectedPrdId.value || FORMULA_TO_PRD_ID[props.activeFormulaId]
  return props.formulaPrds.find((item) => item.id === preferredId) ?? props.formulaPrds[0]
})

function fmtEdge(v) {
  if (!Number.isFinite(v)) return '—'
  if (Math.abs(v) < 0.01) return `${(v * 1e4).toFixed(2)} bps`
  return v.toFixed(4)
}
</script>

<template>
  <section v-if="activePrd" class="cd-section cd-prd-section" data-formula-prd>
    <div class="cd-head-row">
      <h3 class="cd-h">公式 PRD 与对手盘双重视角 · {{ activePrd.title }}</h3>
    </div>
    <div class="cd-prd-pills">
      <button
        v-for="item in formulaPrds"
        :key="item.id"
        type="button"
        class="cd-prd-pill"
        :class="{ active: item.id === activePrd.id }"
        @click="selectedPrdId = item.id"
      >
        {{ item.title.split(' ')[0] }}
      </button>
    </div>
    <div class="cd-prd-block">
      <p><b>使用背景：</b>{{ activePrd.background }}</p>
      <p v-if="activePrd.designIntent"><b>设计意图：</b>{{ activePrd.designIntent }}</p>
      <p v-if="activePrd.reflection"><b>思考与反思：</b>{{ activePrd.reflection }}</p>
      <p><b>适用：</b>{{ activePrd.scenarios.whenToUse }}</p>
      <p><b>禁区：</b>{{ activePrd.scenarios.whenForbidden }}</p>
      <p>
        <b>主体 vs 对手盘：</b>{{ activePrd.counterparties.subject }} ⇄ {{ activePrd.counterparties.object }}（{{
          activePrd.counterparties.valueTransfer
        }}）
      </p>
    </div>
    <div class="cd-prd-perspectives" data-perspective-toggle>
      <button
        v-for="p in activePrd.perspectives"
        :key="p.id"
        type="button"
        class="prd-perspective-btn"
        :class="{ active: p.id === activePrd.activePerspectiveId }"
        :aria-pressed="p.id === activePrd.activePerspectiveId ? 'true' : 'false'"
        @click="emit('set-perspective', activePrd.id, p.id)"
      >
        {{ p.label }}
      </button>
    </div>
    <div v-if="activePrd.activePerspective" class="cd-prd-eval">
      <strong>{{ activePrd.activePerspective.label }} · {{ activePrd.activePerspective.exposure }}</strong>
      <span
        >实时边际：<code>{{ fmtEdge(activePrd.activePerspective.liveEdge) }}</code></span
      >
      <p>{{ activePrd.activePerspective.tacticalVerdict }}</p>
    </div>
  </section>
</template>

<style>
.cd-prd-pills,
.cd-prd-perspectives {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.cd-prd-pill,
.prd-perspective-btn {
  min-height: 22px;
  padding: 2px 7px;
  border: 1px solid var(--line);
  border-radius: var(--r-xs);
  background: var(--surface-alt);
  color: var(--muted);
  font-size: 0.67rem;
  font-weight: 600;
}
.cd-prd-pill.active,
.prd-perspective-btn.active {
  border-color: color-mix(in srgb, var(--green) 45%, transparent);
  background: var(--green-dim);
  color: var(--green);
}
.cd-prd-block,
.cd-prd-eval {
  display: grid;
  gap: 4px;
  font-size: 0.72rem;
  line-height: 1.45;
  color: var(--ink);
}
.cd-prd-block p,
.cd-prd-eval p {
  margin: 0;
}
.cd-prd-eval {
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: var(--r-xs);
  background: var(--surface-alt);
}
</style>
