import { flushPromises, mount } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import VelaChart from '../VelaChart.vue'
import ImpactReferenceLegend from '../ImpactReferenceLegend.vue'

const mocks = vi.hoisted(() => ({
  options: null,
  lab: null,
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

vi.mock('../../stores/labStore.js', () => ({
  useLabStore: () => mocks.lab,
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

function createLabState(rows, overrides = {}) {
  const lab = reactive({
    rows,
    activeRows: rows,
    source: { market: '加密', symbol: 'BTCUSDT', interval: '1d' },
    sourceKey: 'scope-a',
    activeInterval: '1d',
    allSamples: [],
    marketSamples: [],
    costPath: [],
    formulaPath: [],
    replay: { equityCurve: [] },
    graph: { decision: null, position: null },
    workbenchSummary: null,
    chartOverlays: { stockChipProfile: false },
    chartOverlayRevision: 1,
    input: {},
    chartStrategy: null,
    chartStrategyId: 'off',
    chartStrategyCatalog: [],
    intradayChartOverlays: null,
    intradayHudTelemetry: null,
    setChartOverlay: vi.fn((key, value) => {
      lab.chartOverlays[key] = value
      lab.chartOverlayRevision++
    }),
    setInputField: vi.fn((field, value) => {
      lab.input[field] = value
    }),
    setChartStrategy: vi.fn((id) => {
      lab.chartStrategyId = id
    }),
    setHoverIndex: vi.fn(),
    setCursorIndex: vi.fn(),
    useLatestObservation: vi.fn(),
    loadSymbol: vi.fn(),
    setInterval: vi.fn(),
    ...overrides,
  })
  return lab
}

beforeEach(() => {
  vi.clearAllMocks()
})

const stubs = {
  ChartDisplayTools: true,
  ChartStatusBar: true,
  WorkbenchSummary: true,
}

function points(key) {
  return mocks.sync.mock.calls
    .at(-1)[0]
    .groups.flatMap((group) => group.series)
    .find((series) => series.id === key)?.points
}

describe('Vela research view', () => {
  it('syncs imported impact snapshots, hover date and clear without resetting the chart', async () => {
    const rows = makeRows()
    mocks.lab = createLabState(rows)
    const impactMap = { path: rows.map((row) => ({ date: row.date, status: 'ready', nodes: [] })) }
    const wrapper = mount(VelaChart, { props: { impactMap }, global: { stubs } })
    await flushPromises()
    expect(mocks.sync.mock.calls.at(-1)[1].impactMap).toEqual(impactMap)
    mocks.options.onCursor(Date.UTC(2026, 0, 1))
    await flushPromises()
    expect(mocks.lab.setHoverIndex).toHaveBeenCalledWith(0)
    expect(wrapper.getComponent(ImpactReferenceLegend).props('date')).toBe(rows[0].date)
    await wrapper.setProps({ impactMap: null })
    expect(mocks.sync.mock.calls.at(-1)[1].impactMap).toBeNull()
    mocks.lab.setChartOverlay('impactReferenceMap', false)
    await flushPromises()
    expect(wrapper.findComponent(ImpactReferenceLegend).exists()).toBe(false)
    expect(mocks.fit).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('reports synchronous renderer failures from overlay revision updates for workspace recovery', async () => {
    mocks.lab = createLabState(makeRows())
    const wrapper = mount(VelaChart, { global: { stubs } })
    await flushPromises()
    mocks.sync.mockImplementationOnce(() => {
      throw new Error('native renderer failed')
    })
    mocks.lab.setChartOverlay('volume', false)
    await flushPromises()
    expect(wrapper.emitted('fatal-error')[0][0].message).toBe('native renderer failed')
    wrapper.unmount()
  })

  it('fits only after data/scope commands and cleans up on unmount', async () => {
    const rows = makeRows()
    mocks.lab = createLabState(rows)
    const wrapper = mount(VelaChart, { global: { stubs } })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('ready')).toHaveLength(1)
    mocks.lab.setChartOverlay('volume', false)
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(1)
    mocks.lab.sourceKey = 'scope-b'
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(2)
    const nextRows = rows.map((row) => ({ ...row }))
    mocks.lab.rows = nextRows
    mocks.lab.activeRows = nextRows
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(3)
    wrapper.unmount()
    expect(mocks.destroy).toHaveBeenCalledTimes(1)
  })

  it('passes explicit domain gaps and bidirectional delta bands without KDJ/RSI/causalEquilibrium', async () => {
    const rows = makeManyRows(20)
    mocks.lab = createLabState(rows, {
      chartOverlays: { stockChipProfile: false, equityPane: true, volBand: true },
      input: { entryPrice: 100 },
      replay: {
        equityCurve: [
          { date: rows[0].date, equity: 100000 },
          { date: rows[2].date, equity: 100200 },
        ],
      },
      formulaPath: [
        { date: rows[0].date, deltaUpper: 110, deltaLower: 90, deltaShortUpper: 111, deltaShortLower: 89 },
        { date: rows[2].date, deltaUpper: 112, deltaLower: 92, deltaShortUpper: 113, deltaShortLower: 91 },
      ],
    })
    const wrapper = mount(VelaChart, { global: { stubs } })
    await flushPromises()
    expect(points('causalEquilibrium')).toBeUndefined()
    expect(points('kdjK')).toBeUndefined()
    expect(points('rsi')).toBeUndefined()
    expect(points('deltaUpper')).toEqual([
      { time: rows[0].date, value: 110 },
      { time: rows[2].date, value: 112 },
    ])
    expect(points('deltaShortUpper')).toEqual([
      { time: rows[0].date, value: 111 },
      { time: rows[2].date, value: 113 },
    ])
    expect(points('equity')).toEqual([
      { time: rows[0].date, value: 100000 },
      { time: rows[2].date, value: 100200 },
    ])
    expect(points('mark')).toEqual(rows.map((row) => ({ time: row.date, value: rows.at(-1).close })))
    wrapper.unmount()
  })

  it('reanchors on K-bar click without calling adapter.fit() and preserves visible range', async () => {
    const allRows = makeManyRows(10)
    mocks.lab = createLabState(allRows)
    const wrapper = mount(VelaChart, { global: { stubs } })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(1)

    mocks.options.onBarClick(Date.UTC(2026, 0, 4))
    expect(mocks.lab.setCursorIndex).toHaveBeenCalledWith(3)

    mocks.lab.activeRows = allRows.slice(0, 4)
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(1)
    expect(mocks.setVisibleRange).toHaveBeenCalledWith({ from: 1767225600000, to: 1767312000000 })

    const resetBtn = wrapper.find('.chart-reanchor-reset')
    expect(resetBtn.exists()).toBe(true)
    await resetBtn.trigger('click')
    expect(mocks.lab.useLatestObservation).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('resets preserveViewportOnReanchor on tail bar click so subsequent dataset update calls fit()', async () => {
    const allRows = makeManyRows(10)
    mocks.lab = createLabState(allRows)
    const wrapper = mount(VelaChart, { global: { stubs } })
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(1)

    mocks.options.onBarClick(Date.UTC(2026, 0, 10))
    expect(mocks.lab.setCursorIndex).toHaveBeenCalledWith(9)

    const nextRows = makeManyRows(12)
    mocks.lab.rows = nextRows
    mocks.lab.activeRows = nextRows
    await flushPromises()
    expect(mocks.fit).toHaveBeenCalledTimes(2)
    expect(mocks.setVisibleRange).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('bridges Vela market:changed callback cleanly back to store actions', async () => {
    const rows = makeManyRows(10)
    mocks.lab = createLabState(rows, {
      chartStrategyCatalog: [
        { id: 'off', scope: 'all', shortLabel: '关闭', role: 'off' },
        { id: 'lp-carry-hybrid', scope: 'daily', shortLabel: 'LP收租+趋势', role: 'daily' },
        { id: 'intraday-pin-sniper', scope: 'intraday', shortLabel: '插针狙击', role: 'intraday' },
      ],
      intradayHudTelemetry: { interval: '1d' },
    })
    const wrapper = mount(VelaChart, { global: { stubs } })
    await flushPromises()
    expect(wrapper.text()).toContain('LP收租+趋势')
    expect(wrapper.text()).not.toContain('插针狙击')

    mocks.options.onMarketChange({ symbol: 'BTCUSDT', interval: '15m' })
    expect(mocks.lab.setInterval).toHaveBeenCalledWith('15m')
    mocks.options.onMarketChange({ symbol: 'ETHUSDT', interval: '15m' })
    expect(mocks.lab.loadSymbol).toHaveBeenCalledWith('ETHUSDT', '15m')
    wrapper.unmount()
  })
})
