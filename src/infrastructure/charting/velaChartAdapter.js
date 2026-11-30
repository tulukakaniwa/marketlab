import { buildVelaHostOutput, buildVelaResearchGroups } from './velaResearchAdapter.js'
import { waitForChartOperation } from './chartOperation.js'
import { mapDrawingPanes } from './velaDrawingPersistence.js'
import { createVelaWorkspaceShell } from './velaWorkspaceShell.js'
import {
  LAB_MARKERS_STUDY_ID,
  LAB_QUANT_LAYER_ID,
  LAB_SUBPANE_PREFIX,
  defaultQuantLayerInputs,
  ensureVelaQuantLayerRegistered,
  onQuantContextReady,
  onQuantInputsChanged,
  pushQuantLayerData,
  setMarkersPayload,
  setSubpanePayload,
} from './velaQuantLayer.js'

const PROFILE_INPUTS = { rows: 36, valueAreaPct: 70, widthPct: 26, showPoc: true }

function buildQuantHandleInputs(overlays = {}, labInput = {}) {
  const defaults = defaultQuantLayerInputs()
  return {
    costHalfLifeBars: Number.isFinite(labInput.costHalfLifeBars)
      ? labInput.costHalfLifeBars
      : defaults.costHalfLifeBars,
    deltaSlope: Number.isFinite(labInput.deltaSlope) ? labInput.deltaSlope : defaults.deltaSlope,
    showCostBand: overlays.costBand !== false,
    showDeltaBand: overlays.volBand !== false,
    deltaBandMode: labInput.deltaBandMode ?? defaults.deltaBandMode,
    showSessionVwap: overlays.sessionVwap !== false,
    showFundingVwap: overlays.funding8hVwap !== false,
    showMakerLadder: overlays.makerLadder !== false,
    showResonance: overlays.resonanceOverlay !== false,
    showImpactMap: overlays.impactReferenceMap !== false,
    lineWidth: Number.isFinite(labInput.chartLineWidth) ? labInput.chartLineWidth : defaults.lineWidth,
    showBandFill: labInput.chartBandFill !== false,
    ladderSpan: labInput.chartLadderSpan ?? defaults.ladderSpan,
  }
}

function shallowEqualObj(a, b) {
  if (!a || !b) return false
  const keys = Object.keys(b)
  return keys.every((k) => a[k] === b[k])
}

/** Idiomatic Vela chart adapter using singleton quant layer + native indicators without WeakMap monkey-patching. */
export async function createVelaChartAdapter({
  element,
  rows,
  source,
  theme,
  provider = null,
  volumeEnabled = true,
  onCursor,
  onBarClick,
  onOverlayChange,
  onInputChange,
  onMarketChange,
  onError,
  signal,
}) {
  ensureVelaQuantLayerRegistered()

  let chart,
    shell,
    destroyed = false,
    internal = 0,
    revision = 0,
    latestSync = Promise.resolve(),
    paintedResolved = false
  let quantHandle = null,
    markersHandle = null,
    vpvrHandle = null,
    volumeHandle = null
  const subpaneHandles = new Map()
  const paneKeys = new Map([['price', 'price']])
  const subscriptions = []
  let unsubscribeCrosshair = null
  let unsubscribeClick = null
  let resolvePaint
  const painted = new Promise((resolve) => {
    resolvePaint = (ok) => {
      if (paintedResolved) return
      paintedResolved = true
      resolve(ok)
    }
  })

  function mutate(command) {
    internal++
    try {
      return shell ? shell.silently(command) : command()
    } finally {
      internal--
    }
  }

  function rememberPanes() {
    for (const [id, handle] of subpaneHandles) {
      const pane = chart.panes.list().find((item) => item.indicators.some((ind) => ind.id === handle.id))
      if (pane && pane.id !== 'price') paneKeys.set(pane.id, `lab:${id}`)
    }
  }

  function mappedDocument(document) {
    const activePanes = new Set(chart.panes.list().map(({ id }) => id))
    const byKey = new Map([...paneKeys].filter(([id]) => activePanes.has(id)).map(([id, key]) => [key, id]))
    return mapDrawingPanes(document, (key) => byKey.get(paneKeys.get(key) ?? key) ?? key)
  }

  function ensureQuantHandle(overlays, labInput) {
    if (quantHandle && !quantHandle.removed) return quantHandle
    const existing = chart.indicators?.().find((handle) => handle.nativeType === LAB_QUANT_LAYER_ID) ?? null
    if (existing) {
      quantHandle = existing
      return quantHandle
    }
    quantHandle = mutate(() =>
      chart.addNativeIndicator(LAB_QUANT_LAYER_ID, { inputs: buildQuantHandleInputs(overlays, labInput) }),
    )
    return quantHandle
  }

  function syncQuantInputs(overlays, labInput) {
    if (overlays?.priceBands === false) {
      if (quantHandle && !quantHandle.removed) mutate(() => quantHandle.setVisible?.(false))
      return
    }
    const handle = ensureQuantHandle(overlays, labInput)
    if (!handle) return
    const desired = buildQuantHandleInputs(overlays, labInput)
    const current = handle.inputValues?.() ?? null
    mutate(() => {
      handle.setVisible?.(true)
      if (!shallowEqualObj(current, desired)) {
        handle.setInputs?.(desired)
      }
    })
  }

  function handleUserQuantInputs(next) {
    if (internal || destroyed || !next) return
    const overlayPairs = [
      ['costBand', next.showCostBand],
      ['volBand', next.showDeltaBand],
      ['sessionVwap', next.showSessionVwap],
      ['funding8hVwap', next.showFundingVwap],
      ['makerLadder', next.showMakerLadder],
      ['resonanceOverlay', next.showResonance],
      ['impactReferenceMap', next.showImpactMap],
    ]
    for (const [key, val] of overlayPairs) {
      if (typeof val === 'boolean') onOverlayChange?.(key, val)
    }
    if (Number.isFinite(Number(next.costHalfLifeBars)) && Number(next.costHalfLifeBars) >= 2) {
      onInputChange?.('costHalfLifeBars', Math.round(Number(next.costHalfLifeBars)))
    }
    if (Number.isFinite(Number(next.deltaSlope)) && Number(next.deltaSlope) > 0) {
      onInputChange?.('deltaSlope', Number(next.deltaSlope))
    }
    if (typeof next.deltaBandMode === 'string') {
      onInputChange?.('deltaBandMode', next.deltaBandMode)
    }
    if (Number.isFinite(Number(next.lineWidth)) && Number(next.lineWidth) > 0) {
      onInputChange?.('chartLineWidth', Number(next.lineWidth))
    }
    if (typeof next.showBandFill === 'boolean') {
      onInputChange?.('chartBandFill', next.showBandFill)
    }
    if (typeof next.ladderSpan === 'string') {
      onInputChange?.('chartLadderSpan', next.ladderSpan)
    }
  }

  function syncNativeVolume(enabled) {
    const existing = volumeHandle ?? chart.indicators?.().find((handle) => handle.nativeType === 'volume') ?? null
    if (enabled) {
      if (!existing) {
        volumeHandle = mutate(() =>
          chart.addNativeIndicator('volume', { inputs: { upColor: '#0e7558', downColor: '#a93226' } }),
        )
      } else {
        volumeHandle = existing
        mutate(() => existing.setVisible?.(true))
      }
    } else if (existing) {
      mutate(() => existing.remove())
      volumeHandle = null
    }
  }

  function syncNativeVpvr(enabled, paintEnabled) {
    if (!enabled) {
      if (vpvrHandle) {
        mutate(() => vpvrHandle.remove())
        vpvrHandle = null
      }
      return
    }
    if (!vpvrHandle) {
      vpvrHandle =
        chart.indicators?.().find((handle) => handle.nativeType === 'vpvr') ??
        mutate(() => chart.addNativeIndicator('vpvr', { inputs: PROFILE_INPUTS }))
    }
    if (vpvrHandle) {
      mutate(() => {
        vpvrHandle.moveTo?.('price')
        vpvrHandle.setVisible?.(paintEnabled !== false)
      })
    }
  }

  function syncSubpanes(model) {
    const subGroups = buildVelaResearchGroups(model, 'lab').filter((group) => !group.overlay)
    const activeByGroup = new Map()
    for (const group of subGroups) {
      const prev = activeByGroup.get(group.groupId) ?? []
      activeByGroup.set(group.groupId, [...prev, ...group.output.series])
    }
    for (const [groupId, handle] of subpaneHandles) {
      if (!activeByGroup.has(groupId)) {
        mutate(() => handle.remove())
        subpaneHandles.delete(groupId)
      }
    }
    for (const [groupId, series] of activeByGroup) {
      setSubpanePayload(chart.data, groupId, { series })
      if (!subpaneHandles.has(groupId)) {
        const handle = mutate(() => chart.addNativeIndicator(`${LAB_SUBPANE_PREFIX}${groupId}`))
        subpaneHandles.set(groupId, handle)
      }
    }
  }

  function sync(model, input) {
    if (destroyed) return Promise.resolve()
    const labInput = input.labInput ?? {}
    syncQuantInputs(input.overlays, labInput)
    const hidden = input.overlays?.priceBands === false
    const payload = {
      revision: ++revision,
      destroyed: false,
      hidden,
      costPath: input.costPath ?? [],
      formulaPath: input.formulaPath ?? [],
      showCostBand: !hidden && input.overlays?.costBand !== false,
      showDeltaBand: !hidden && input.overlays?.volBand !== false,
      deltaBandMode: labInput.deltaBandMode ?? 'auto',
      lineWidth: Number.isFinite(labInput.chartLineWidth) ? labInput.chartLineWidth : 1.25,
      showBandFill: labInput.chartBandFill !== false,
      ladderSpan: labInput.chartLadderSpan ?? 'right-shelf',
      impactMap: input.impactMap ?? null,
      impactEnabled: !hidden && input.overlays?.impactReferenceMap !== false,
      intradayOverlays: input.intradayOverlays ?? null,
      onPaint: () => resolvePaint(true),
    }
    pushQuantLayerData(chart.data, payload)
    setMarkersPayload(chart.data, buildVelaHostOutput(input, 'lab'))
    syncSubpanes(model)
    syncNativeVolume(input.overlays?.volume !== false)
    syncNativeVpvr(input.overlays?.stockChipProfile !== false, input.profilePaintEnabled !== false)
    rememberPanes()
    latestSync = Promise.resolve()
    return latestSync
  }

  async function whenReady() {
    await latestSync
  }

  function setRows(nextRows, nextSource) {
    pushQuantLayerData(chart?.data, { revision: ++revision, destroyed: false })
    return shell.setRows(nextRows, nextSource)
  }

  function openQuantSettings() {
    if (destroyed || !chart) return false
    const handle = ensureQuantHandle({}, {})
    if (!handle?.id) return false
    if (typeof chart.openIndicatorSettings === 'function') {
      chart.openIndicatorSettings(handle.id)
      return true
    }
    if (typeof chart.renderer?.openIndicatorSettings === 'function') {
      chart.renderer.openIndicatorSettings(handle.id)
      return true
    }
    return false
  }

  function destroy() {
    if (destroyed) return
    destroyed = true
    resolvePaint(false)
    signal?.removeEventListener('abort', destroy)
    unsubscribeCrosshair?.()
    unsubscribeClick?.()
    subscriptions.forEach((unsub) => unsub())
    if (chart?.data) {
      onQuantInputsChanged(chart.data, null)
      pushQuantLayerData(chart.data, { revision: ++revision, destroyed: true })
    }
    shell?.destroy()
  }

  try {
    if (signal?.aborted) throw new DOMException('图表初始化已取消', 'AbortError')
    signal?.addEventListener('abort', destroy, { once: true })
    shell = await createVelaWorkspaceShell({
      element,
      rows,
      source,
      theme,
      provider,
      volumeEnabled,
      onMarketChange,
      signal,
    })
    if (destroyed || signal?.aborted) {
      shell.destroy()
      throw new DOMException('图表初始化已取消', 'AbortError')
    }
    chart = shell.chart
    quantHandle = mutate(() => chart.addNativeIndicator(LAB_QUANT_LAYER_ID))
    markersHandle = mutate(() => chart.addNativeIndicator(LAB_MARKERS_STUDY_ID))
    onQuantInputsChanged(chart.data, handleUserQuantInputs)
    onQuantContextReady(chart.data, () => {
      if (!destroyed) resolvePaint(true)
    })

    subscriptions.push(
      chart.on('indicator:error', ({ id, error }) => {
        if (destroyed) return
        if ([quantHandle?.id, markersHandle?.id, vpvrHandle?.id].includes(id)) onError?.(error)
      }),
    )
    subscriptions.push(chart.on('indicator:moved', rememberPanes))
    subscriptions.push(
      chart.on('indicator:added', ({ id }) => {
        if (internal || destroyed) return
        const found = chart.indicators?.().find((h) => h.id === id && h.nativeType === LAB_QUANT_LAYER_ID)
        if (found) {
          quantHandle = found
          onOverlayChange?.('priceBands', true)
        }
      }),
    )
    subscriptions.push(
      chart.on('indicator:removed', ({ id }) => {
        if (internal || destroyed) return
        if (id === quantHandle?.id) {
          quantHandle = null
          onOverlayChange?.('priceBands', false)
        } else if (id === vpvrHandle?.id) {
          vpvrHandle = null
          onOverlayChange?.('stockChipProfile', false)
        } else if (id === volumeHandle?.id) {
          volumeHandle = null
          onOverlayChange?.('volume', false)
        }
      }),
    )
    subscriptions.push(
      chart.on('indicator:visibility', ({ id, visible }) => {
        if (internal || destroyed) return
        if (id === quantHandle?.id) onOverlayChange?.('priceBands', visible)
        else if (id === vpvrHandle?.id) onOverlayChange?.('stockChipProfile', visible)
        else if (id === volumeHandle?.id) onOverlayChange?.('volume', visible)
      }),
    )
    unsubscribeCrosshair = chart.renderer.onCrosshairMove(({ time }) => onCursor?.(time))
    unsubscribeClick = chart.renderer.onClick?.(({ time }) => {
      if (time !== null && time !== undefined) onBarClick?.(time)
    })
    await waitForChartOperation(Promise.resolve(), { signal, label: 'Vela 研究图层' })
    return {
      chart,
      sync,
      whenReady,
      openQuantSettings,
      repaint: () => pushQuantLayerData(chart?.data, { revision: ++revision, destroyed }),
      destroy,
      painted,
      exportDrawings: () => mapDrawingPanes(chart.drawings.toJSON(), (pane) => paneKeys.get(pane) ?? pane),
      importDrawings: (document) => {
        rememberPanes()
        chart.drawings.fromJSON(mappedDocument(document))
      },
      setRows,
      setTheme: shell.setTheme,
      resize: shell.resize,
      fit: shell.fit,
      getVisibleRange: () => chart.renderer.getVisibleRange?.() ?? null,
      setVisibleRange: (range) => {
        if (range) chart.renderer.setVisibleRange?.(range)
      },
    }
  } catch (error) {
    destroy()
    throw error
  }
}
