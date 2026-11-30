import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createVelaChartAdapter } from '../velaChartAdapter.js'
import { LAB_MARKERS_STUDY_ID, LAB_QUANT_LAYER_ID, unregisterVelaQuantLayer } from '../velaQuantLayer.js'

const state = vi.hoisted(() => ({ descriptors: new Map(), layers: new Map(), charts: [], ready: null }))
vi.mock('@luxalgo/vela/plugin', () => ({
  getNativeIndicator: (key) => state.descriptors.get(key),
  registerNativeIndicator: (value) => state.descriptors.set(value.type, value),
  unregisterNativeIndicator: (key) => state.descriptors.delete(key),
  registerRendererLayer: (value) => state.layers.set(value.id, value),
  unregisterRendererLayer: (key) => state.layers.delete(key),
}))
vi.mock('../velaWorkspaceShell.js', async () => {
  const { createVelaWorkspaceShellMock } = await import('./velaChartAdapterTestMock.js')
  return createVelaWorkspaceShellMock(state)
})

beforeEach(() => {
  unregisterVelaQuantLayer()
  state.descriptors.clear()
  state.layers.clear()
  state.charts.length = 0
  state.ready = null
  for (const type of ['volume', 'vpvr']) {
    state.descriptors.set(type, {
      type,
      overlay: true,
      create: () => ({ start: (context) => context.emit({}), setInputs() {}, stop() {} }),
    })
  }
})

const rows = [{ date: '2026-10-08', open: 8, high: 10, low: 7, close: 9, volume: 120 }]
const model = {
  dates: [rows[0].date],
  groups: [
    {
      id: 'greeks',
      label: 'Greeks',
      active: true,
      series: [
        { id: 'bsDelta', label: 'Delta', color: '#a93226', active: true, points: [{ time: rows[0].date, value: 0.4 }] },
      ],
      guides: [],
    },
  ],
}
const input = {
  rows,
  costPath: [{ date: rows[0].date, anchor: 9, lower: 8.5, upper: 9.5 }],
  formulaPath: [{ date: rows[0].date, deltaLower: 8, deltaUpper: 10 }],
  markers: [{ time: rows[0].date, position: 'belowBar', shape: 'arrowUp', text: 'B' }],
  intradayOverlays: {
    makerRungs: [
      { index: 0, side: 'sell', price: 9.8, weight: 0.6, blocked: false },
      { index: 1, side: 'sell', price: 10.2, weight: 0, blocked: true },
    ],
  },
  overlays: { volume: true, stockChipProfile: true, priceBands: true, costBand: true, volBand: true },
  profilePaintEnabled: true,
}

describe('idiomatic Vela chart adapter', () => {
  it('registers singleton quant layer once across mounts and pushes shallow updates without drawings JSON churn', async () => {
    const view1 = await createVelaChartAdapter({ element: {}, rows, theme: 'light' })
    const view2 = await createVelaChartAdapter({ element: {}, rows, theme: 'light' })
    expect(state.layers.has(LAB_QUANT_LAYER_ID)).toBe(true)
    expect(state.layers.get(LAB_QUANT_LAYER_ID).placement).toBe('above-data')
    expect(state.descriptors.has(LAB_QUANT_LAYER_ID)).toBe(true)
    expect(state.descriptors.has(LAB_MARKERS_STUDY_ID)).toBe(true)

    const chart = state.charts[0]
    await view1.sync(model, input)
    const quantHandle = chart.handles.find((h) => h.nativeType === LAB_QUANT_LAYER_ID)
    expect(quantHandle).toBeTruthy()
    expect(quantHandle.context.pushData).toHaveBeenCalledWith(
      expect.objectContaining({
        revision: 1,
        showCostBand: true,
        showDeltaBand: true,
        intradayOverlays: input.intradayOverlays,
      }),
    )
    expect(chart.drawings.fromJSON).not.toHaveBeenCalled()

    await view1.sync(model, { ...input, overlays: { volume: false, stockChipProfile: false } })
    expect(quantHandle.context.pushData).toHaveBeenCalledWith(expect.objectContaining({ revision: 2 }))
    view1.destroy()
    view2.destroy()
  })

  it('forwards native volume/vpvr removal back to onOverlayChange', async () => {
    const onOverlayChange = vi.fn()
    const view = await createVelaChartAdapter({ element: {}, rows, theme: 'light', onOverlayChange })
    const chart = state.charts[0]
    await view.sync(model, input)
    const vpvr = chart.handles.find((h) => h.nativeType === 'vpvr')
    const volume = chart.handles.find((h) => h.nativeType === 'volume')
    vpvr.setVisible(false)
    expect(onOverlayChange).toHaveBeenCalledWith('stockChipProfile', false)
    volume.remove()
    expect(onOverlayChange).toHaveBeenCalledWith('volume', false)
    view.destroy()
  })

  it('exposes native legend + gear settings schema on quant layer and routes user input changes to Pinia callbacks', async () => {
    const onOverlayChange = vi.fn()
    const onInputChange = vi.fn()
    const view = await createVelaChartAdapter({
      element: {},
      rows,
      theme: 'light',
      onOverlayChange,
      onInputChange,
    })
    const chart = state.charts[0]
    chart.openIndicatorSettings = vi.fn()
    await view.sync(model, input)

    const quantDescriptor = state.descriptors.get(LAB_QUANT_LAYER_ID)
    expect(quantDescriptor.legend).toBe(true)
    expect(quantDescriptor.inputsSchema().map((s) => s.key)).toEqual(
      expect.arrayContaining(['costHalfLifeBars', 'deltaSlope', 'deltaBandMode', 'lineWidth', 'ladderSpan']),
    )

    const quantHandle = chart.handles.find((h) => h.nativeType === LAB_QUANT_LAYER_ID)
    expect(view.openQuantSettings()).toBe(true)
    expect(chart.openIndicatorSettings).toHaveBeenCalledWith(quantHandle.id)

    quantHandle.setInputs({
      costHalfLifeBars: 28,
      deltaSlope: 0.45,
      deltaBandMode: 'both',
      showDeltaBand: false,
      lineWidth: 2,
      ladderSpan: 'full',
    })
    expect(onInputChange).toHaveBeenCalledWith('costHalfLifeBars', 28)
    expect(onInputChange).toHaveBeenCalledWith('deltaSlope', 0.45)
    expect(onInputChange).toHaveBeenCalledWith('deltaBandMode', 'both')
    expect(onInputChange).toHaveBeenCalledWith('chartLineWidth', 2)
    expect(onInputChange).toHaveBeenCalledWith('chartLadderSpan', 'full')
    expect(onOverlayChange).toHaveBeenCalledWith('volBand', false)
    view.destroy()
  })
})
