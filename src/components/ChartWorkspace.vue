<script setup>
import { computed, ref } from 'vue'
import { useChartWorkspace } from '../composables/useChartWorkspace.js'
import { useLabStore } from '../stores/labStore.js'

const props = defineProps({
  impactMap: { type: Object, default: null },
  theme: { type: String, default: 'light' },
})

const emit = defineEmits(['open-market-impact', 'open-portfolio-rotation'])
const lab = useLabStore()
const workspace = useChartWorkspace()
const runtimeLoading = ref(false)
const currentComponent = computed(() => workspace.activeComponent.value)
const engineKey = computed(() => `vela:${lab.sourceKey}`)
const switchLoading = computed(() => workspace.loading.value || runtimeLoading.value)

function handleFailure(error) {
  runtimeLoading.value = false
  workspace.fallback(error)
}
function handleReady() {
  runtimeLoading.value = false
  workspace.confirmReady()
}
function handleLoading(value) {
  runtimeLoading.value = value
}
</script>

<template>
  <div class="chart-workspace">
    <component
      :is="currentComponent"
      v-if="currentComponent"
      :key="engineKey"
      :impact-map="props.impactMap"
      :theme="props.theme"
      @loading-change="handleLoading"
      @fatal-error="handleFailure"
      @ready="handleReady"
      @open-market-impact="emit('open-market-impact')"
      @open-portfolio-rotation="emit('open-portfolio-rotation')"
    />
    <section v-else class="main-chart-shell">
      <div class="chart-workspace-state" role="status" :aria-busy="switchLoading">
        <p>{{ workspace.fallbackError.value || (switchLoading ? '正在加载 Vela 研究图…' : '图表未就绪') }}</p>
        <button v-if="!switchLoading" type="button" class="chart-retry-btn" @click="workspace.retry">重试加载</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.chart-workspace-state {
  display: grid;
  gap: 10px;
  place-content: center;
  justify-items: center;
  color: var(--muted);
  padding: 24px;
  text-align: center;
}
.chart-workspace-state p {
  margin: 0;
  font-size: 0.82rem;
}
.chart-retry-btn {
  padding: 6px 14px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
  font-size: 0.76rem;
  font-weight: 700;
  cursor: pointer;
}
.chart-retry-btn:hover {
  border-color: var(--green);
  color: var(--green);
}
</style>
