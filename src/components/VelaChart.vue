<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ChartStatusBar from './ChartStatusBar.vue'
import ChartDisplayTools from './ChartDisplayTools.vue'
import ChartStrategyBar from './ChartStrategyBar.vue'
import WorkbenchSummary from './WorkbenchSummary.vue'
import ImpactReferenceLegend from './ImpactReferenceLegend.vue'
import { buildChartMarkers } from '../domain/research-visualization/chartMarkers.js'
import { toVelaTime } from '../infrastructure/charting/velaResearchAdapter.js'
import { createVelaChartAdapter } from '../infrastructure/charting/velaChartAdapter.js'
import { createMarketLabDataProvider, stripMarketLabPrefix } from '../infrastructure/charting/marketLabDataProvider.js'
import { waitForChartOperation } from '../infrastructure/charting/chartOperation.js'
import { useMarketLabChartIndicators } from '../composables/useMarketLabChartIndicators.js'
import { useVelaDrawings } from '../composables/useVelaDrawings.js'
import { useBreakpoint } from '../composables/useBreakpoint.js'
import { useLabStore } from '../stores/labStore.js'

const props = defineProps({
  impactMap: { type: Object, default: null },
  theme: { type: String, default: 'light' },
})
const emit = defineEmits(['ready', 'fatal-error', 'open-market-impact', 'open-portfolio-rotation'])
const lab = useLabStore()
const el = ref(null),
  loading = ref(true)
const { isMobile } = useBreakpoint()
const showProfile = computed(() => lab.chartOverlays?.stockChipProfile !== false && !isMobile.value)
const model = useMarketLabChartIndicators(lab)
const cursorIndex = ref(null)
const isReanchored = computed(() => Array.isArray(lab.rows) && lab.activeRows.length < lab.rows.length)
const provenanceModeLabel = computed(() => {
  const mode = lab.intradayChartOverlays?.provenance?.dataMode ?? lab.intradayHudTelemetry?.provenance?.dataMode
  if (mode === 'live') return '实时 · Binance'
  if (mode === 'fallback') return '离线兜底 · 静态样本'
  return '静态样本'
})
const isCryptoIntraday = computed(() => {
  const raw = lab.intradayHudTelemetry?.interval ?? lab.source?.interval ?? lab.source?.timeframe ?? '1d'
  return String(raw).toLowerCase() !== '1d'
})
let adapter = null,
  disposed = false,
  observer = null,
  themeObserver = null
let fittedRows = null,
  fittedAllRows = null,
  fittedScope = '',
  rowGeneration = 0,
  preserveViewportOnReanchor = false,
  savedVisibleRange = null
const controller = new AbortController()
const drawing = useVelaDrawings({
  getAdapter: () => adapter,
  getScope: () => lab.sourceKey,
  getAnchorTime: () => toVelaTime(lab.activeRows[0]?.date),
})
const provider = createMarketLabDataProvider(() => ({
  rows: lab.activeRows,
  source: lab.source,
  interval: lab.activeInterval,
  symbols: [
    ...(lab.marketSamples ?? []),
    ...(lab.cryptoPresets ?? []).map((p) => ({ ...p, market: '加密' })),
    ...(lab.source?.symbol ? [lab.source] : []),
  ],
}))

onMounted(async () => {
  try {
    const initialRows = lab.activeRows
    const initialSource = lab.source
    const next = await createVelaChartAdapter({
      element: el.value,
      rows: lab.activeRows,
      source: lab.source,
      theme: props.theme,
      provider,
      volumeEnabled: lab.chartOverlays?.volume !== false,
      onCursor: handleCursor,
      onBarClick: handleBarClick,
      onOverlayChange: (key, value) => lab.setChartOverlay?.(key, value),
      onInputChange: (field, value) => lab.setInputField?.(field, value),
      onMarketChange: ({ symbol, interval }) => {
        if (disposed) return
        const cleanSymbol = symbol ? stripMarketLabPrefix(symbol) : symbol
        if (interval && interval !== lab.activeInterval && (!cleanSymbol || cleanSymbol === lab.source?.symbol)) {
          lab.setInterval?.(interval)
        } else if (
          cleanSymbol &&
          (cleanSymbol !== lab.source?.symbol || (interval && interval !== lab.activeInterval))
        ) {
          lab.loadSymbol?.(cleanSymbol, interval ?? lab.activeInterval)
        }
      },
      onError: handleFailure,
      signal: controller.signal,
    })
    if (disposed) {
      next.destroy()
      return
    }
    adapter = next
    if (initialRows !== lab.activeRows || initialSource !== lab.source)
      await adapter.setRows(lab.activeRows, lab.source)
    if (disposed) return
    await sync()
    if (disposed) return
    drawing.attach()
    adapter.fit()
    fittedRows = lab.activeRows
    fittedAllRows = lab.rows
    fittedScope = lab.sourceKey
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
  [
    () => lab.chartOverlayRevision,
    () => lab.replay,
    () => props.impactMap,
    () => lab.intradayChartOverlays,
    () => lab.chartStrategy,
    () => lab.graph?.decision,
    showProfile,
  ],
  () => sync().catch(handleFailure),
)
watch(
  () => [lab.activeRows, lab.sourceKey, lab.source?.symbol, lab.source?.interval, lab.source?.timeframe],
  async () => {
    const generation = ++rowGeneration
    cursorIndex.value = null
    lab.setHoverIndex?.(null)
    if (!adapter) return
    const sameDataset = Boolean(
      lab.rows && lab.rows === fittedAllRows && lab.sourceKey === fittedScope && lab.activeRows !== fittedRows,
    )
    const shouldPreserveViewport = sameDataset
    const rangeToRestore = shouldPreserveViewport
      ? ((preserveViewportOnReanchor ? savedVisibleRange : null) ?? adapter.getVisibleRange?.() ?? null)
      : null
    preserveViewportOnReanchor = false
    savedVisibleRange = null
    try {
      await adapter.setRows(lab.activeRows, lab.source)
      if (disposed || generation !== rowGeneration) return
      await sync()
      if (disposed || generation !== rowGeneration) return
      drawing.loadScope()
      if (shouldPreserveViewport) {
        if (rangeToRestore) adapter.setVisibleRange?.(rangeToRestore)
      } else if (lab.activeRows !== fittedRows || lab.sourceKey !== fittedScope) {
        adapter.fit()
      }
      fittedRows = lab.activeRows
      fittedAllRows = lab.rows
      fittedScope = lab.sourceKey
    } catch (error) {
      if (!disposed && generation === rowGeneration) emit('fatal-error', error)
    }
  },
)
watch(() => props.theme, syncTheme)

async function sync() {
  if (!adapter || disposed) return
  await adapter.sync(model.value, {
    rows: lab.activeRows,
    interval: lab.source?.timeframe ?? lab.source?.interval ?? lab.activeInterval ?? null,
    costPath: lab.costPath,
    formulaPath: lab.formulaPath,
    impactMap: props.impactMap,
    intradayOverlays: lab.intradayChartOverlays,
    overlays: lab.chartOverlays,
    labInput: lab.input,
    profilePaintEnabled: !isMobile.value,
    markers: buildChartMarkers({
      rows: lab.activeRows,
      replay: lab.replay,
      decision: lab.graph?.decision,
      overlays: lab.chartOverlays,
      formulaPath: lab.formulaPath,
      strategyMarkers: lab.chartStrategy?.markers ?? [],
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
  const index = time === null ? -1 : lab.activeRows.findIndex((row) => toVelaTime(row.date) === time)
  cursorIndex.value = index < 0 ? null : index
  lab.setHoverIndex?.(cursorIndex.value)
}
function handleBarClick(time) {
  if (time === null || time === undefined) return
  const searchRows = Array.isArray(lab.rows) && lab.rows.length ? lab.rows : lab.activeRows
  const index = searchRows.findIndex((row) => toVelaTime(row.date) === time)
  if (index < 0) return
  if (index === lab.activeRows.length - 1) {
    savedVisibleRange = null
    preserveViewportOnReanchor = false
  } else {
    savedVisibleRange = adapter?.getVisibleRange?.() ?? null
    preserveViewportOnReanchor = true
  }
  lab.setCursorIndex?.(index)
}
</script>

<template>
  <div class="main-chart-shell" :aria-busy="loading">
    <div class="main-chart-chrome">
      <div class="chart-control-deck">
        <ChartDisplayTools
          :overlays="lab.chartOverlays"
          :ready="!loading"
          :chip-available="!isMobile"
          chip-source="Vela 可见区间成交量分布（OHLCV 代理）"
          @set-overlay="(key, value) => lab.setChartOverlay(key, value)"
          @open-settings="() => adapter?.openQuantSettings?.()"
        />
        <ChartStatusBar :input="lab.input" @change="(field, value) => lab.setInputField(field, value)" />
      </div>

      <ChartStrategyBar
        v-if="lab.chartStrategyCatalog?.length"
        :strategy-id="lab.chartStrategyId"
        :catalog="lab.chartStrategyCatalog"
        :strategy="lab.chartStrategy"
        :intraday-hud="lab.intradayHudTelemetry"
        :is-intraday="isCryptoIntraday"
        :ready="!loading"
        @select="(id) => lab.setChartStrategy(id)"
        @open-rotation="emit('open-portfolio-rotation')"
      />

      <div
        v-if="lab.workbenchSummary || lab.chartOverlays?.impactReferenceMap !== false || lab.intradayHudTelemetry"
        class="chart-telemetry-strip"
      >
        <WorkbenchSummary v-if="lab.workbenchSummary" :model="lab.workbenchSummary" compact />
        <span class="chart-provenance-chip" :class="lab.intradayChartOverlays?.provenance?.dataMode">
          {{ provenanceModeLabel }} · research-only / scenario-proxy
        </span>
        <button
          v-if="isReanchored"
          type="button"
          class="chart-reanchor-reset"
          title="回到最新 K 线"
          @click="lab.useLatestObservation?.()"
        >
          回到最新 ({{ lab.activeRows.length }}/{{ lab.rows.length }})
        </button>
        <ImpactReferenceLegend
          v-if="lab.chartOverlays?.impactReferenceMap !== false"
          :snapshot="impactMap"
          :date="lab.activeRows[cursorIndex ?? lab.activeRows.length - 1]?.date"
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
