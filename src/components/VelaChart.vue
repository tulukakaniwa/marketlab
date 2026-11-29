<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ChartStatusBar from './ChartStatusBar.vue'
import ChartDisplayTools from './ChartDisplayTools.vue'
import ChartStrategyBar from './ChartStrategyBar.vue'
import WorkbenchSummary from './WorkbenchSummary.vue'
import PriceReferenceLegend from './PriceReferenceLegend.vue'
import ImpactReferenceLegend from './ImpactReferenceLegend.vue'
import { buildChartMarkers } from '../domain/research-visualization/chartMarkers.js'
import { toVelaTime } from '../infrastructure/charting/velaResearchAdapter.js'
import { createVelaChartAdapter } from '../infrastructure/charting/velaChartAdapter.js'
import { waitForChartOperation } from '../infrastructure/charting/chartOperation.js'
import { useMarketLabChartIndicators } from '../composables/useMarketLabChartIndicators.js'
import { useVelaDrawings } from '../composables/useVelaDrawings.js'
import { useBreakpoint } from '../composables/useBreakpoint.js'

const props = defineProps({
  rows: { type: Array, required: true },
  source: { type: Object, default: null },
  costPath: { type: Array, required: true },
  formulaPath: { type: Array, required: true },
  causalPath: { type: Array, default: () => [] },
  centerPath: { type: Array, default: () => [] },
  referenceMap: { type: Object, default: null },
  referenceQuery: { type: Object, default: null },
  impactMap: { type: Object, default: null },
  centerConfig: { type: Object, default: () => ({}) },
  entryPrice: { type: Number, required: true },
  replay: { type: Object, required: true },
  market: { type: Object, default: null },
  decision: { type: Object, default: null },
  position: { type: Object, default: null },
  summary: { type: Object, default: null },
  drawingScope: { type: String, default: '' },
  overlays: { type: Object, required: true },
  input: { type: Object, required: true },
  chartStrategy: { type: Object, default: null },
  chartStrategyId: { type: String, default: 'off' },
  chartStrategyCatalog: { type: Array, default: () => [] },
  theme: { type: String, default: 'light' },
})
const emit = defineEmits([
  'cursor-change',
  'param-change',
  'center-input-change',
  'set-overlay',
  'set-chart-strategy',
  'ready',
  'fatal-error',
  'open-market-impact',
  'open-portfolio-rotation',
])
const el = ref(null),
  loading = ref(true)
const { isMobile } = useBreakpoint()
const showProfile = computed(() => props.overlays.stockChipProfile !== false && !isMobile.value)
const model = useMarketLabChartIndicators(props)
const cursorIndex = ref(null)
let adapter = null,
  disposed = false,
  observer = null,
  themeObserver = null
let fittedRows = null,
  fittedScope = '',
  rowGeneration = 0
const controller = new AbortController()
const drawing = useVelaDrawings({
  getAdapter: () => adapter,
  getScope: () => props.drawingScope,
  getAnchorTime: () => toVelaTime(props.rows[0]?.date),
})

onMounted(async () => {
  try {
    const initialRows = props.rows
    const initialSource = props.source
    const initialScope = props.drawingScope
    const next = await createVelaChartAdapter({
      element: el.value,
      rows: props.rows,
      source: props.source,
      theme: props.theme,
      onCursor: handleCursor,
      onOverlayChange: (key, value) => emit('set-overlay', key, value),
      onCenterInputChange: (command) => {
        if (!disposed) emit('center-input-change', { ...command, sourceKey: initialScope })
      },
      onError: handleFailure,
      signal: controller.signal,
    })
    if (disposed) {
      next.destroy()
      return
    }
    adapter = next
    if (initialRows !== props.rows || initialSource !== props.source) await adapter.setRows(props.rows, props.source)
    if (disposed) return
    await sync()
    if (disposed) return
    drawing.attach()
    adapter.fit()
    fittedRows = props.rows
    fittedScope = props.drawingScope
    observer = new ResizeObserver(() => {
      adapter?.resize()
    })
    observer.observe(el.value)
    themeObserver = new MutationObserver(syncTheme)
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    syncTheme()
    await waitForChartOperation(adapter.painted, { signal: controller.signal, label: 'Vela 首帧' })
    if (disposed) return
    loading.value = false
    emit('ready')
  } catch (error) {
    if (!disposed) emit('fatal-error', error)
  }
})
onBeforeUnmount(() => {
  disposed = true
  drawing.dispose()
  controller.abort()
  rowGeneration++
  observer?.disconnect()
  themeObserver?.disconnect()
  adapter?.destroy()
})
watch(
  () => [
    model.value,
    props.decision,
    props.replay,
    props.chartStrategy,
    props.overlays,
    props.centerConfig,
    props.referenceMap,
    props.impactMap,
  ],
  () => sync().catch(handleFailure),
  { deep: true },
)
watch(
  () => [props.rows, props.drawingScope, props.source?.symbol, props.source?.interval, props.source?.timeframe],
  async () => {
    const generation = ++rowGeneration
    cursorIndex.value = null
    emit('cursor-change', null)
    if (!adapter) return
    try {
      await adapter.setRows(props.rows, props.source)
      if (disposed || generation !== rowGeneration) return
      await sync()
      if (disposed || generation !== rowGeneration) return
      drawing.loadScope()
      if (props.rows !== fittedRows || props.drawingScope !== fittedScope) adapter.fit()
      fittedRows = props.rows
      fittedScope = props.drawingScope
    } catch (error) {
      if (!disposed && generation === rowGeneration) emit('fatal-error', error)
    }
  },
)
watch(() => props.theme, syncTheme)
watch(showProfile, () => sync().catch(handleFailure))

async function sync() {
  if (!adapter || disposed) return
  await adapter.sync(model.value, {
    rows: props.rows,
    interval: props.source?.timeframe ?? props.source?.interval ?? null,
    costPath: props.costPath,
    referenceMap: props.referenceMap,
    impactMap: props.impactMap,
    centerConfig: props.centerConfig,
    overlays: props.overlays,
    profilePaintEnabled: !isMobile.value,
    markers: buildChartMarkers({
      rows: props.rows,
      replay: props.replay,
      decision: props.decision,
      overlays: props.overlays,
      formulaPath: props.formulaPath,
      strategyMarkers: props.chartStrategy?.markers ?? [],
    }),
  })
  await adapter.whenReady()
  if (!disposed) {
    drawing.refresh()
  }
}
function handleFailure(error) {
  if (!disposed) emit('fatal-error', error)
}
function syncTheme() {
  adapter?.setTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light')
}
function handleCursor(time) {
  const index = time === null ? -1 : props.rows.findIndex((row) => toVelaTime(row.date) === time)
  cursorIndex.value = index < 0 ? null : index
  emit('cursor-change', cursorIndex.value)
}
</script>

<template>
  <div class="main-chart-shell" :aria-busy="loading">
    <div class="main-chart-chrome">
      <div class="chart-control-deck">
        <ChartDisplayTools
          :overlays="overlays"
          :ready="!loading"
          :chip-available="!isMobile"
          chip-source="Vela 可见区间成交量分布（OHLCV 代理）"
          @set-overlay="(key, value) => emit('set-overlay', key, value)"
        />
        <ChartStatusBar :input="input" @change="(field, value) => emit('param-change', field, value)" />
      </div>

      <ChartStrategyBar
        v-if="chartStrategyCatalog.length"
        :strategy-id="chartStrategyId"
        :catalog="chartStrategyCatalog"
        :strategy="chartStrategy"
        :ready="!loading"
        @select="(id) => emit('set-chart-strategy', id)"
        @open-rotation="emit('open-portfolio-rotation')"
      />

      <div
        v-if="summary || overlays.priceReferenceMap !== false || overlays.impactReferenceMap !== false"
        class="chart-telemetry-strip"
      >
        <WorkbenchSummary v-if="summary" :model="summary" compact />
        <PriceReferenceLegend
          v-if="overlays.priceReferenceMap !== false"
          :snapshot="referenceMap"
          :query="referenceQuery"
          :date="rows[cursorIndex ?? rows.length - 1]?.date"
          :band-visible="overlays.priceBands !== false && overlays.costBand !== false"
        />
        <ImpactReferenceLegend
          v-if="overlays.impactReferenceMap !== false"
          :snapshot="impactMap"
          :date="rows[cursorIndex ?? rows.length - 1]?.date"
          @open-research="emit('open-market-impact')"
        />
      </div>
    </div>

    <div class="main-chart-stage">
      <div ref="el" class="main-chart-canvas" />
      <span v-if="loading" class="vela-chart-loading" role="status">正在初始化图表…</span>
    </div>
  </div>
</template>

<style scoped>
.main-chart-shell[aria-busy='true'] .main-chart-canvas {
  pointer-events: none;
}
.vela-chart-loading {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--muted);
  font-size: 0.78rem;
  pointer-events: none;
}
</style>
