<script setup>
defineProps({
  prdEvaluations: { type: Array, default: () => [] },
  activePrd: { type: Object, default: null },
  activeFormulaId: { type: String, default: 'exponential-delta-bands' },
  surfacePolarity: { type: Number, default: 1 },
})

const emit = defineEmits(['select-formula', 'select-perspective'])

function statusLabel(status) {
  if (status === 'blocked') return '阻断禁区'
  if (status === 'warning') return '风险预警'
  if (status === 'active') return '条件放行'
  return '待输入'
}

function fmtEdge(v) {
  if (!Number.isFinite(v)) return '—'
  if (Math.abs(v) < 0.01) return `${(v * 1e4).toFixed(2)} bps`
  return v.toFixed(4)
}
</script>

<template>
  <section class="fs-card fs-prd-card" aria-label="公式 PRD 与主客体视角切换">
    <div class="fs-card-head">
      <h2>公式 PRD · 主客体博弈视角</h2>
      <span class="fs-badge" :class="`is-${activePrd?.scenarios?.currentStatus ?? 'muted'}`">
        {{ statusLabel(activePrd?.scenarios?.currentStatus) }} · 极性
        {{ surfacePolarity > 0 ? '+1' : surfacePolarity < 0 ? '-1' : '0' }}
      </span>
    </div>

    <label class="fs-prd-select-row">
      <span>选择 v2 算子</span>
      <select
        aria-label="v2 核心公式 PRD"
        :value="activeFormulaId"
        @change="emit('select-formula', $event.target.value)"
      >
        <option v-for="item in prdEvaluations" :key="item.id" :value="item.id">
          {{ item.title }}
        </option>
      </select>
    </label>

    <div v-if="activePrd" class="fs-prd-body">
      <div class="fs-prd-line">
        <strong>使用背景：</strong>
        <span>{{ activePrd.background }}</span>
      </div>
      <div v-if="activePrd.designIntent" class="fs-prd-line">
        <strong>设计意图：</strong>
        <span>{{ activePrd.designIntent }}</span>
      </div>
      <div v-if="activePrd.reflection" class="fs-prd-line fs-prd-reflection">
        <strong>思考与反思：</strong>
        <span>{{ activePrd.reflection }}</span>
      </div>
      <div class="fs-prd-line">
        <strong>适用/禁区：</strong>
        <span>{{ activePrd.scenarios.whenToUse }} ｜ 禁区：{{ activePrd.scenarios.whenForbidden }}</span>
      </div>
      <div class="fs-prd-line">
        <strong>主体 vs 对手盘：</strong>
        <span>
          {{ activePrd.counterparties.subject }} ⇄ {{ activePrd.counterparties.object }}（{{
            activePrd.counterparties.valueTransfer
          }}）
        </span>
      </div>

      <div class="fs-prd-perspectives" data-perspective-toggle role="group" aria-label="视角切换">
        <button
          v-for="p in activePrd.perspectives"
          :key="p.id"
          type="button"
          class="prd-perspective-btn"
          :class="{ active: p.id === activePrd.activePerspectiveId }"
          :aria-pressed="p.id === activePrd.activePerspectiveId"
          :aria-label="`perspective: ${p.label}`"
          @click="emit('select-perspective', activePrd.id, p.id)"
        >
          {{ p.label }}
        </button>
      </div>

      <div v-if="activePrd.activePerspective" class="fs-prd-verdict">
        <span
          >曝光：<code>{{ activePrd.activePerspective.exposure }}</code></span
        >
        <span
          >实时边际：<code>{{ fmtEdge(activePrd.activePerspective.liveEdge) }}</code></span
        >
        <p>{{ activePrd.activePerspective.tacticalVerdict }}</p>
      </div>
    </div>
  </section>
</template>
