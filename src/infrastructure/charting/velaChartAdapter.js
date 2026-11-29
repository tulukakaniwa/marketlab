import { registerRendererLayer, unregisterRendererLayer } from '@luxalgo/vela/plugin'
import { buildVelaResearchGroups, buildVelaHostOutput, toVelaTime } from './velaResearchAdapter.js'
import { waitForChartOperation } from './chartOperation.js'
import { mapDrawingPanes } from './velaDrawingPersistence.js'
import { createVelaNativeStudies } from './velaNativeStudies.js'
import { createVelaWorkspaceShell } from './velaWorkspaceShell.js'
import { createVelaNativeRegistry } from './velaNativeRegistry.js'
import { createVelaPriceReferenceLayer } from './velaPriceReferenceLayer.js'

let sequence = 0

/** View adapter only: native indicators consume domain query results, never run formulas. */
export async function createVelaChartAdapter({
  element,
  rows,
  source,
  theme,
  onCursor,
  onBarClick,
  onOverlayChange,
  onCenterInputChange,
  onError,
  signal,
}) {
  const prefix = `market-lab-${++sequence}`
  const hostType = `${prefix}-host`
  const subscriptions = []
  let chart,
    shell,
    hostContext,
    destroyed = false,
    studies = null,
    internal = 0,
    syncGeneration = 0,
    latestSync = Promise.resolve()
  let frameSequence = 0
  let referenceInput = null
  let observationDate = null
  const paneKeys = new Map([['price', 'price']])
  let unsubscribe = null
  let unsubscribeClick = null
  let resolvePaint
  const painted = new Promise((resolve) => {
    resolvePaint = resolve
  })

  registerRendererLayer(
    createVelaPriceReferenceLayer({ id: hostType, isDestroyed: () => destroyed, onPaint: () => resolvePaint(true) }),
  )

  function mutate(command) {
    internal++
    try {
      return shell ? shell.silently(command) : command()
    } finally {
      internal--
    }
  }

  function rememberPanes() {
    for (const [key, record] of registry.records) {
      const pane = chart.panes.list().find((pane) => pane.indicators.some(({ id }) => id === record.handle?.id))
      if (pane && pane.id !== 'price') paneKeys.set(pane.id, `lab:${key}`)
    }
    const volumePane = studies?.getVolumePane()
    if (volumePane) paneKeys.set(volumePane.id, 'lab:volume')
  }

  function mappedDocument(document) {
    const activePanes = new Set(chart.panes.list().map(({ id }) => id))
    const byKey = new Map([...paneKeys].filter(([id]) => activePanes.has(id)).map(([id, key]) => [key, id]))
    return mapDrawingPanes(document, (key) => byKey.get(paneKeys.get(key) ?? key) ?? key)
  }

  function restoreChangedPaneBindings() {
    rememberPanes()
    const previous = chart.drawings.toJSON()
    const next = mappedDocument(previous)
    if (next.drawings.some((drawing, index) => drawing.paneId !== previous.drawings[index]?.paneId)) {
      chart.drawings.fromJSON(next)
    }
  }

  function repaint() {
    hostContext?.pushData({ frame: ++frameSequence, ...referenceInput })
  }

  const registry = createVelaNativeRegistry({
    prefix,
    getChart: () => chart,
    getShell: () => shell,
    getObservationDate: () => observationDate,
    isDestroyed: () => destroyed,
    mutate,
    rememberPanes,
    onHostContext: (ctx) => {
      hostContext = ctx
    },
    repaint,
    onCenterInputChange,
  })

  function sync(model, input) {
    if (destroyed) return Promise.resolve()
    const generation = ++syncGeneration
    referenceInput = {
      referenceMap: input.referenceMap,
      impactMap: input.impactMap,
      impactEnabled: input.overlays.impactReferenceMap !== false,
      costPath: input.overlays.priceBands !== false && input.overlays.costBand !== false ? input.costPath : [],
      enabled: input.overlays.priceReferenceMap !== false,
      intradayOverlays: input.intradayOverlays ?? null,
    }
    repaint()
    observationDate = input.rows?.at(-1)?.date ?? null
    const groups = buildVelaResearchGroups(model, prefix)
    const centerCatalog = buildVelaResearchGroups(
      {
        dates: model.dates,
        groups: [
          {
            id: 'price',
            active: true,
            series: (model.centerDescriptors ?? []).map((series) => ({ ...series, active: true })),
          },
        ],
      },
      prefix,
    )
    centerCatalog.forEach((group) => registry.ensureRecord(group, input.centerConfig, false))

    groups.push({ id: 'host', title: '研究标记', overlay: true, output: buildVelaHostOutput(input, prefix) })
    const ids = new Set(groups.map((group) => group.id))
    for (const [id, record] of registry.registered) {
      if (ids.has(id)) continue
      record.output = {
        ...record.output,
        series: record.output.series.map((series) => ({
          ...series,
          points: model.dates.map((date) => ({ time: toVelaTime(date), value: null })),
        })),
      }
    }
    for (const [id, record] of registry.records) {
      if (!ids.has(id) && !record.userHidden) {
        record.removed = true
        record.controller.abort()
        record.offError?.()
        mutate(() => record.handle.remove())
        registry.records.delete(id)
      }
    }
    const pending = groups.map((group) => {
      const record = registry.ensureRecord(group, input.centerConfig)
      const sig = record.controller.signal
      return waitForChartOperation(record.ready, { signal: sig, label: `Vela ${group.title}` }).catch((error) => {
        if (!sig.aborted) throw error
      })
    })
    pending.push(
      studies.sync({
        volume: input.overlays.volume !== false,
        profile: input.overlays.stockChipProfile !== false,
        profilePaintEnabled: input.profilePaintEnabled !== false,
        volumeBackgrounds: buildVelaHostOutput({ ...input, overlays: { regime: true } }, prefix).backgrounds,
      }),
    )
    latestSync = Promise.all(pending).then(() => {
      if (destroyed || generation !== syncGeneration) return
      restoreChangedPaneBindings()
      repaint()
    })
    return latestSync
  }

  async function whenReady() {
    let pending
    do {
      pending = latestSync
      await pending
    } while (pending !== latestSync && !destroyed)
  }

  function setRows(nextRows, nextSource) {
    referenceInput = null
    repaint()
    return shell.setRows(nextRows, nextSource)
  }

  function destroy() {
    if (destroyed) return
    destroyed = true
    referenceInput = null
    resolvePaint(false)
    signal?.removeEventListener('abort', destroy)
    unsubscribe?.()
    unsubscribeClick?.()
    subscriptions.forEach((unsub) => unsub())
    studies?.destroy()
    shell?.destroy()
    registry.clearAll()
    unregisterRendererLayer(hostType)
  }

  try {
    if (signal?.aborted) throw new DOMException('图表初始化已取消', 'AbortError')
    signal?.addEventListener('abort', destroy, { once: true })
    shell = await createVelaWorkspaceShell({ element, rows, source, theme, signal })
    if (destroyed || signal?.aborted) {
      shell.destroy()
      throw new DOMException('图表初始化已取消', 'AbortError')
    }
    chart = shell.chart
    studies = createVelaNativeStudies({
      chart,
      signal,
      onOverlayChange,
      onError,
      runSilent: (command) => shell.silently(command),
    })
    subscriptions.push(
      chart.on('indicator:error', ({ id, error }) => {
        if (destroyed) return
        const handle = chart.indicators().find((handle) => handle.id === id)
        const record = [...registry.registered.values()].find((record) => record.type === handle?.nativeType)
        if (!record && !['volume', 'vpvr'].includes(handle?.nativeType)) return
        record?.rejectStarted?.(error)
        onError?.(error)
      }),
    )
    subscriptions.push(
      chart.on('indicator:added', ({ id }) => {
        if (internal || destroyed) return
        const handle = chart.indicators().find((handle) => handle.id === id)
        const found = [...registry.registered].find(([, record]) => record.type === handle?.nativeType)
        if (!found || found[1].handle?.id === id) return
        const [key, record] = found
        record.offError?.()
        record.handle = handle
        record.userHidden = false
        record.offError = handle.on('error', ({ error }) => record.rejectStarted?.(error))
        registry.records.set(key, record)
        registry.notifyCenterInputs(record, false)
        if (record.overlayKey) onOverlayChange?.(record.overlayKey, true)
        record.ready
          .then(() => {
            if (!destroyed) {
              restoreChangedPaneBindings()
              repaint()
            }
          })
          .catch((error) => {
            if (!destroyed) onError?.(error)
          })
      }),
    )
    subscriptions.push(
      chart.on('indicator:inputs', ({ id }) => {
        if (internal || destroyed) return
        const record = [...registry.records.values()].find((record) => record.handle?.id === id)
        registry.notifyCenterInputs(record)
      }),
    )
    subscriptions.push(chart.on('indicator:moved', rememberPanes))
    subscriptions.push(
      chart.on('indicator:removed', ({ id }) => {
        if (internal || destroyed) return
        for (const [key, record] of registry.records) {
          if (record.handle?.id !== id) continue
          record.removed = true
          record.controller.abort()
          record.offError?.()
          registry.records.delete(key)
          if (record.overlayKey) onOverlayChange?.(record.overlayKey, false)
        }
      }),
    )
    subscriptions.push(
      chart.on('indicator:visibility', ({ id, visible }) => {
        if (internal || destroyed) return
        const record = [...registry.records.values()].find((record) => record.handle?.id === id)
        if (record?.overlayKey) {
          record.userHidden = !visible
          onOverlayChange?.(record.overlayKey, visible)
        }
      }),
    )
    unsubscribe = chart.renderer.onCrosshairMove(({ time }) => onCursor?.(time))
    unsubscribeClick = chart.renderer.onClick?.(({ time }) => {
      if (time !== null && time !== undefined) onBarClick?.(time)
    })
    return {
      chart,
      sync,
      whenReady,
      repaint,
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
