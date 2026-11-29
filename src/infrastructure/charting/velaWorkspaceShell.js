import { VelaWorkspace } from '@luxalgo/vela/workspace'
import { applyPlotOverlayTokens } from '@luxalgo/vela/ui'
import { resolveTheme } from '@luxalgo/vela'
import {
  MARKETLAB_PROVIDER_ID,
  allowedVelaTimeframes,
  fromVelaTimeframe,
  stripMarketLabPrefix,
} from './marketLabDataProvider.js'
import { resolveBarDurationMs, toVelaBars, toVelaTimeframe } from './velaResearchAdapter.js'
import { waitForChartOperation } from './chartOperation.js'

/** Idiomatic Vela workspace shell: native statusline, native volume, unlocked timeframes, bidirectional market sync. */
export async function createVelaWorkspaceShell({
  element,
  rows = [],
  source,
  theme = 'light',
  provider = null,
  volumeEnabled = true,
  onMarketChange = null,
  signal,
} = {}) {
  if (signal?.aborted) throw abortError()
  let workspace,
    cell,
    chart,
    destroyed = false,
    generation = 0,
    applyingStoreMarket = false
  let currentSource = source,
    appTheme = theme
  const subscriptions = []

  function assertLive() {
    if (destroyed || signal?.aborted) throw abortError()
  }
  function silently(command) {
    assertLive()
    let result
    cell.history.silently(() => {
      result = command()
    })
    return result
  }
  function syncAppearance() {
    if (destroyed) return
    const config = chart.renderer.getConfig()
    applyPlotOverlayTokens(cell.host, resolveTheme(appTheme), config)
  }
  async function setRows(nextRows, nextSource = currentSource) {
    assertLive()
    const ticket = ++generation
    const next = Array.isArray(nextRows) ? nextRows : []
    applyingStoreMarket = true
    try {
      await waitForChartOperation(
        silently(() =>
          chart.setMarket({
            data: toVelaBars(next),
            symbol: sourceSymbol(nextSource),
            timeframe: sourceTimeframe(nextSource, next),
          }),
        ),
        { signal, label: 'Vela 本地行情' },
      )
    } finally {
      applyingStoreMarket = false
    }
    assertLive()
    if (ticket !== generation) return
    currentSource = nextSource
    syncAppearance()
  }
  function destroy() {
    if (destroyed) return
    destroyed = true
    generation++
    signal?.removeEventListener('abort', destroy)
    subscriptions.forEach((unsubscribe) => unsubscribe())
    workspace?.destroy()
  }

  try {
    workspace = new VelaWorkspace(element, {
      layout: false,
      persist: false,
      providers: provider ? { [MARKETLAB_PROVIDER_ID]: () => provider } : undefined,
      data: toVelaBars(rows),
      symbol: sourceSymbol(source),
      timeframe: sourceTimeframe(source, rows),
      timeframes: allowedVelaTimeframes(source),
      theme,
      live: false,
      logScale: true,
      currentPriceLine: true,
      volume: Boolean(volumeEnabled),
      drawings: true,
      drawingToolbar: true,
      statusline: true,
      bottombar: true,
      watermark: true,
      topbar: { left: ['style', 'indicators', 'undo-redo'], right: ['panels', 'screenshot'] },
      settings: { hidden: ['symbol.timezone', 'trading-session', 'advanced.bars'] },
    })
    cell = workspace.active
    chart = cell.chart
    signal?.addEventListener('abort', destroy, { once: true })
    subscriptions.push(chart.renderer.onConfigChanged(syncAppearance))
    subscriptions.push(
      chart.on('theme:changed', (nextTheme) => {
        appTheme = nextTheme
        syncAppearance()
      }),
    )
    subscriptions.push(
      chart.on('market:changed', ({ symbol, timeframe }) => {
        if (destroyed || applyingStoreMarket) return
        const cleanSymbol = symbol ? stripMarketLabPrefix(symbol) : symbol
        onMarketChange?.({ symbol: cleanSymbol, timeframe, interval: fromVelaTimeframe(timeframe) })
      }),
    )
    syncAppearance()
    await waitForChartOperation(chart.ready(), { signal, label: 'Vela 原生工作台' })
    assertLive()
    return {
      workspace,
      chart,
      setRows,
      silently,
      setTheme(next) {
        assertLive()
        appTheme = next
        workspace.setTheme(next)
        syncAppearance()
      },
      resize: () => {
        assertLive()
        workspace.resize()
      },
      fit: () => {
        assertLive()
        cell.resetView()
      },
      destroy,
    }
  } catch (error) {
    destroy()
    throw error
  }
}

function sourceSymbol(source) {
  return String(source?.symbol || source?.id || source?.label || 'LOCAL')
}

function sourceTimeframe(source, rows = []) {
  const explicit = source?.timeframe ?? source?.interval
  if (explicit !== undefined && explicit !== null && String(explicit).trim() !== '') {
    return toVelaTimeframe(explicit)
  }
  if (
    Array.isArray(rows) &&
    rows.length >= 2 &&
    rows.some((r) => typeof r?.date === 'string' && r.date.includes('T'))
  ) {
    const minutes = Math.round(resolveBarDurationMs(rows) / 60000)
    if (Number.isFinite(minutes) && minutes > 0 && minutes < 1440) {
      return toVelaTimeframe(`${minutes}m`)
    }
  }
  return toVelaTimeframe(explicit)
}

function abortError() {
  return new DOMException('图表初始化已取消', 'AbortError')
}
