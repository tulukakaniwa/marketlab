import { flushPromises, mount } from '@vue/test-utils'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import VelaChart from '../VelaChart.vue'
import PriceReferenceLegend from '../PriceReferenceLegend.vue'
import ImpactReferenceLegend from '../ImpactReferenceLegend.vue'
const mocks = vi.hoisted(() => ({
  options: null,
  chart: {
    resize: vi.fn(),
    setTheme: vi.fn(),
    on: () => vi.fn(),
    drawings: { canUndo: () => false, canRedo: () => false, all: () => [], setTool: vi.fn() },
  },
  sync: vi.fn(async () => {}),
  whenReady: vi.fn(async () => {}),
  fit: vi.fn(),
  destroy: vi.fn(),
  setRows: vi.fn(async () => {}),
  setTheme: vi.fn(),
  resize: vi.fn(),
  getVisibleRange: vi.fn(() => ({ from: 1767225600000, to: 1767312000000 })),
  setVisibleRange: vi.fn(),
  exportDrawings: () => ({ version: 1, drawings: [] }),
  importDrawings: vi.fn(),
  painted: Promise.resolve(true),
}))
vi.mock('../../infrastructure/charting/velaChartAdapter.js', () => ({
  createVelaChartAdapter: async (options) => {
    mocks.options = options
    return mocks
  },
}))
vi.mock('../../composables/useBreakpoint.js', () => ({ useBreakpoint: () => ({ isMobile: { value: false } }) }))
class FakeObserver {
  observe = vi.fn()
  disconnect = vi.fn()
}
const oldResize = globalThis.ResizeObserver,
  oldMutation = globalThis.MutationObserver
globalThis.ResizeObserver = FakeObserver
globalThis.MutationObserver = FakeObserver
afterAll(() => {
  globalThis.ResizeObserver = oldResize
  globalThis.MutationObserver = oldMutation
})
beforeEach(() => vi.clearAllMocks())
const stubs = {
  ChartDisplayTools: true,
  ChartStatusBar: true,
  WorkbenchSummary: true,
}

describe('Vela research view', () => {
  it('syncs imported impact snapshots, hover date and clear without resetting the chart', async () => {
    const rows = makeRows()
    const impactMap = { path: rows.map((row) => ({ date: row.date, status: 'ready', nodes: [] })) }
    const wrapper = mount(VelaChart, { props: { ...makeProps(rows), impactMap }, global: { stubs } })
    await flushPromises()
    expect(mocks.sync.mock.calls.at(-1)[1].impactMap).toEqual(impactMap)
    mocks.options.onCursor(Date.UTC(2026, 0, 1))
    await flushPromises()
    expect(wrapper.getComponent(ImpactReferenceLegend).props('date')).toBe(rows[0].date)
    await wrapper.setProps({ impactMap: null })
    expect(mocks.sync.mock.calls.at(-1)[1].impactMap).toBeNull()
    await wrapper.setProps({ overlays: { impactReferenceMap: false } })
    expect(wrapper.findComponent(ImpactReferenceLegend).exists()).toBe(false)
    expect(mocks.fit).toHaveBeenCalledOnce()
    wrapper.unmount()
  })
  it('syncs reference snapshots and overlay commands without refitting, with date-correct hover details', async () => {
    const rows = makeRows()
    const referenceMap = {
      sourceKey: 'scope-a',
      asOfDate: rows[1].date,
      path: rows.map((row, index) => ({
        date: row.date,
        status: 'ready',
        sampleSize: 8 + index,
        nodes: [{ price: 90 + index, share: 0.25, intensity: 1, side: 'below', isPoc: true }],
      })),
    }
    const props = {
      ...makeProps(rows),
      referenceMap,
      referenceQuery: { status: 'ready', sourceKey: 'scope-a', asOfDate: rows[1].date },
    }
    const wrapper = mount(VelaChart, { props, global: { stubs } })
    await flushPromises()
    expect(mocks.sync.mock.calls.at(-1)[1].referenceMap).toEqual(referenceMap)
    expect(wrapper.findComponent(PriceReferenceLegend).props('date')).toBe(rows[1].date)
    mocks.options.onCursor(Date.UTC(2026, 0, 1))
    await flushPromises()
    expect(wrapper.findComponent(PriceReferenceLegend).props('date')).toBe(rows[0].date)
    expect(wrapper.find('.price-reference-node b').text()).toBe('90')
    await wrapper.setProps({ referenceMap: null, referenceQuery: { ...props.referenceQuery, status: 'computing' } })
    await flushPromises()
    expect(mocks.sync.mock.calls.at(-1)[1].referenceMap).toBeNull()
    expect(wrapper.findAll('.price-reference-node')).toHaveLength(0)
    expect(wrapper.findComponent(PriceReferenceLegend).text()).toContain('计算中')
    await wrapper.setProps({ overlays: { ...props.overlays, priceReferenceMap: false } })
    expect(mocks.sync.mock.calls.at(-1)[1].overlays.priceReferenceMap).toBe(false)
    expect(wrapper.findComponent(PriceReferenceLegend).exists()).toBe(false)
    expect(mocks.fit).toHaveBeenCalledOnce()
    wrapper.unmount()
  })
  it('forwards center settings as source-scoped commands and syncs their domain values without refitting', async () => {
    const rows = makeRows()
    const change = vi.fn()
    const config = { statisticalCenter: { lookback: 120, minObservations: 60 }, vwapCost: { lookback: 120 } }
    const path = [{ date: rows[0].date, vwapCostPrice: 99, centerStates: { vwapCost: { status: 'ready' } } }]
    const wrapper = mount(VelaChart, {
      props: { ...makeProps(rows), centerPath: path, centerConfig: config, onCenterInputChange: change },
      global: { stubs },
    })
    await flushPromises()
    expect(points('vwapCost')).toEqual([{ time: rows[0].date, value: 99 }])
    expect(mocks.sync.mock.calls.at(-1)[1].centerConfig).toEqual(config)
    const nativeChange = mocks.options.onCenterInputChange
    nativeChange({ formula: 'vwapCost', key: 'lookback', value: 90 })
    expect(wrapper.emitted('center-input-change')).toEqual([
      [{ formula: 'vwapCost', key: 'lookback', value: 90, sourceKey: 'scope-a' }],
    ])
    await wrapper.setProps({ centerConfig: { ...config, vwapCost: { lookback: 90 } } })
    expect(mocks.sync.mock.calls.at(-1)[1].centerConfig.vwapCost.lookback).toBe(90)
    expect(mocks.fit).toHaveBeenCalledOnce()
    wrapper.unmount()
    nativeChange({ formula: 'vwapCost', key: 'lookback', value: 60 })
    expect(change).toHaveBeenCalledOnce()
  })
  it('reports synchronous renderer failures from overlay commands for workspace recovery', async () => {
    const wrapper = mount(VelaChart, { props: makeProps(makeRows()), global: { stubs } })
    await flushPromises()
    mocks.sync.mockImplementationOnce(() => {
      throw new Error('native renderer failed')
    })
    await wrapper.setProps({ overlays: { stockChipProfile: false, volume: false } })
    await flushPromises()
    expect(wrapper.emitted('fatal-error')[0][0].message).toBe('native renderer failed')
    wrapper.unmount()
  })
  it('fits only after data/scope commands and cleans up on unmount', async () => {
    const rows = makeRows()
    const wrapper = mount(VelaChart, { props: makeProps(rows), global: { stubs } })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('ready')).toHaveLength(1)
    await wrapper.setProps({ entryPrice: 101, decision: { state: 'watch' } })
    await wrapper.setProps({ overlays: { stockChipProfile: false, volume: false } })
    expect(mocks.fit).toHaveBeenCalledTimes(1)
    await wrapper.setProps({ drawingScope: 'scope-b' })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(2)
    await wrapper.setProps({ rows: rows.map((row) => ({ ...row })) })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(3)
    wrapper.unmount()
    expect(mocks.destroy).toHaveBeenCalledTimes(1)
  })
  it('passes explicit domain gaps and point data without synthesizing formula values', async () => {
    const rows = makeManyRows(20)
    const wrapper = mount(VelaChart, {
      props: {
        ...makeProps(rows),
        overlays: { stockChipProfile: false, equityPane: true, kdjPane: true, rsiPane: true },
        replay: {
          equityCurve: [
            { date: rows[0].date, equity: 100000 },
            { date: rows[2].date, equity: 100200 },
          ],
        },
        causalPath: [
          { date: rows[1].date, equilibriumPrice: 101 },
          { date: rows[3].date, equilibriumPrice: 103 },
        ],
        formulaPath: [
          { date: rows[0].date, deltaUpper: 110, deltaLower: 90 },
          { date: rows[2].date, deltaUpper: 112, deltaLower: 92 },
        ],
      },
      global: { stubs },
    })
    await flushPromises()
    expect(points('causalEquilibrium')).toEqual([
      { time: rows[1].date, value: 101 },
      { time: rows[3].date, value: 103 },
    ])
    await wrapper.setProps({ causalPath: [] })
    expect(points('causalEquilibrium')).toBeUndefined()
    expect(points('deltaUpper')).toEqual([
      { time: rows[0].date, value: 110 },
      { time: rows[2].date, value: 112 },
    ])
    expect(points('equity')).toEqual([
      { time: rows[0].date, value: 100000 },
      { time: rows[2].date, value: 100200 },
    ])
    expect(points('mark')).toEqual(rows.map((row) => ({ time: row.date, value: rows.at(-1).close })))
    for (const key of ['kdjK', 'kdjJ', 'rsi'])
      expect(points(key).every((point) => Number.isFinite(point.value))).toBe(true)
    wrapper.unmount()
  })

  it('reanchors on K-bar click without calling adapter.fit() and preserves visible range', async () => {
    const allRows = makeManyRows(10)
    const wrapper = mount(VelaChart, {
      props: { ...makeProps(allRows), allRows },
      global: { stubs },
    })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(1)

    mocks.options.onBarClick(Date.UTC(2026, 0, 4))
    expect(wrapper.emitted('reanchor')).toEqual([[3]])

    await wrapper.setProps({ rows: allRows.slice(0, 4) })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(1)
    expect(mocks.setVisibleRange).toHaveBeenCalledWith({ from: 1767225600000, to: 1767312000000 })

    const resetBtn = wrapper.find('.chart-reanchor-reset')
    expect(resetBtn.exists()).toBe(true)
    await resetBtn.trigger('click')
    expect(wrapper.emitted('use-latest')).toHaveLength(1)
    wrapper.unmount()
  })

  it('resets preserveViewportOnReanchor on tail bar click so subsequent dataset update calls fit() (T3.4)', async () => {
    const allRows = makeManyRows(10)
    const wrapper = mount(VelaChart, {
      props: { ...makeProps(allRows), allRows },
      global: { stubs },
    })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(1)

    // Click already-active tail bar (index 9) -> activeRows does not change
    mocks.options.onBarClick(Date.UTC(2026, 0, 10))
    expect(wrapper.emitted('reanchor')).toEqual([[9]])

    // Later, a new dataset arrives on the same drawingScope -> must fit(), never restore stale range
    const nextRows = makeManyRows(12)
    await wrapper.setProps({ rows: nextRows, allRows: nextRows })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(2)
    expect(mocks.setVisibleRange).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('scopes ChartStrategyBar to daily strategies on 1d crypto interval', async () => {
    const rows = makeManyRows(10)
    const wrapper = mount(VelaChart, {
      props: {
        ...makeProps(rows),
        source: { market: '加密', symbol: 'BTCUSDT', interval: '1d' },
        chartStrategyCatalog: [
          { id: 'off', scope: 'all', shortLabel: '关闭', role: 'off' },
          { id: 'lp-carry-hybrid', scope: 'daily', shortLabel: 'LP收租+趋势', role: 'daily' },
          { id: 'intraday-pin-sniper', scope: 'intraday', shortLabel: '插针狙击', role: 'intraday' },
        ],
        intradayHud: { interval: '1d' },
      },
      global: { stubs },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('LP收租+趋势')
    expect(wrapper.text()).not.toContain('插针狙击')
    wrapper.unmount()
  })
})
function points(key) {
  return mocks.sync.mock.calls
    .at(-1)[0]
    .groups.flatMap((group) => group.series)
    .find((series) => series.id === key)?.points
}
function makeProps(rows) {
  return {
    rows,
    costPath: [],
    formulaPath: [],
    entryPrice: 100,
    replay: { equityCurve: [] },
    drawingScope: 'scope-a',
    overlays: { stockChipProfile: false },
    input: {},
  }
}

function makeRows() {
  return [
    { date: '2026-01-01', open: 99, high: 102, low: 98, close: 101, volume: 1000 },
    { date: '2026-01-02', open: 101, high: 104, low: 100, close: 103, volume: 1200 },
  ]
}

function makeManyRows(count) {
  return Array.from({ length: count }, (_, index) => {
    const close = 100 + index
    return {
      date: new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10),
      open: close - 1,
      high: close + 1,
      low: close - 2,
      close,
      volume: 1000 + index,
    }
  })
}
