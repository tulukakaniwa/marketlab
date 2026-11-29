import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createVelaWorkspaceShell } from '../velaWorkspaceShell.js'

const state = vi.hoisted(() => ({ workspaces: [], ready: null, nextMarkets: [], tokens: [] }))

function events() {
  const listeners = new Map()
  return {
    on(name, handler) {
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(handler)
      return () => listeners.get(name).delete(handler)
    },
    emit(name, value) {
      for (const handler of listeners.get(name) ?? []) handler(value)
    },
    count: () => [...listeners.values()].reduce((count, set) => count + set.size, 0),
  }
}

vi.mock('@luxalgo/vela/workspace', () => ({
  VelaWorkspace: class {
    constructor(element, options) {
      this.element = element
      this.options = options
      this.registeredProviders = new Map()
      for (const [name, make] of Object.entries(options.providers ?? {})) {
        this.registeredProviders.set(name, make())
      }
      const bus = events(),
        config = events()
      const features = { priceStyle: 'candles', candleVisible: true }
      this.chart = {
        ...bus,
        market: { symbol: options.symbol, timeframe: options.timeframe },
        replay: { state: { active: false } },
        ready: () => state.ready ?? Promise.resolve(),
        renderer: {
          get: (name) => features[name],
          set: vi.fn((name, value) => {
            features[name] = value
          }),
          getConfig: () => ({ candles: { upColor: '#123', downColor: '#456' } }),
          onConfigChanged: (handler) => config.on('change', handler),
        },
        setMarket: vi.fn((next) => {
          this.chart.market = { ...this.chart.market, ...next }
          bus.emit('market:changed', { symbol: next.symbol, timeframe: next.timeframe })
          return state.nextMarkets.shift() ?? Promise.resolve()
        }),
      }
      this.active = {
        host: document.createElement('div'),
        chart: this.chart,
        history: { silently: vi.fn((command) => command()) },
        setSymbol: vi.fn((symbol) => this.chart.setMarket({ symbol, timeframe: this.chart.market.timeframe })),
        setTimeframe: vi.fn((timeframe) => this.chart.setMarket({ symbol: this.chart.market.symbol, timeframe })),
        resetView: vi.fn(),
      }
      this.destroy = vi.fn()
      this.resize = vi.fn()
      this.setTheme = vi.fn((theme) => bus.emit('theme:changed', theme))
      state.workspaces.push(this)
    }
  },
}))
vi.mock('@luxalgo/vela/ui', () => ({
  applyPlotOverlayTokens: (host, theme, config) => state.tokens.push({ host, theme, config }),
}))
vi.mock('@luxalgo/vela', () => ({ resolveTheme: (theme) => theme }))

beforeEach(() => {
  state.workspaces.length = state.tokens.length = state.nextMarkets.length = 0
  state.ready = null
})

const rows = [{ date: '2026-10-08', open: 9, high: 12, low: 8, close: 11, volume: 120 }]
const source = { symbol: 'BTCUSDT', market: '加密', interval: '15m', label: 'BTCUSDT' }

describe('idiomatic Vela workspace shell', () => {
  it('enables native volume, native statusline, unlocked crypto timeframes, and DataProvider', async () => {
    const provider = { info: () => ({ name: 'marketlab', capabilities: {} }), getBars: async () => [] }
    const shell = await createVelaWorkspaceShell({
      element: {},
      rows,
      source,
      theme: 'dark',
      provider,
      volumeEnabled: true,
    })
    const workspace = state.workspaces[0]
    expect(workspace.options).toMatchObject({
      layout: false,
      persist: false,
      timeframe: '15',
      timeframes: ['5', '15', '60', '240', '1D'],
      symbol: 'BTCUSDT',
      statusline: true,
      volume: true,
      drawings: true,
      drawingToolbar: true,
      bottombar: true,
    })
    expect(typeof workspace.options.providers.marketlab).toBe('function')
    expect(workspace.options.providers.marketlab()).toBe(provider)
    expect(workspace.registeredProviders.get('marketlab')).toBe(provider)
    expect(state.tokens.at(-1)).toMatchObject({ host: workspace.active.host, theme: 'dark' })
    shell.fit()
    shell.resize()
    expect(workspace.active.resetView).toHaveBeenCalledOnce()
    expect(workspace.resize).toHaveBeenCalledOnce()
    shell.destroy()
    expect(workspace.destroy).toHaveBeenCalledOnce()
    expect(workspace.chart.count()).toBe(0)
  })

  it('forwards user-initiated market:changed events while suppressing setRows re-entrancy', async () => {
    const onMarketChange = vi.fn()
    const shell = await createVelaWorkspaceShell({ element: {}, rows, source, onMarketChange })
    await shell.setRows(rows, { symbol: 'ETHUSDT', market: '加密', interval: '1h' })
    expect(onMarketChange).not.toHaveBeenCalled()

    shell.workspace.active.setTimeframe('240')
    expect(onMarketChange).toHaveBeenCalledWith({ symbol: 'ETHUSDT', timeframe: '240', interval: '4h' })

    shell.workspace.active.setSymbol('marketlab:SOLUSDT')
    expect(onMarketChange).toHaveBeenLastCalledWith({ symbol: 'SOLUSDT', timeframe: '240', interval: '4h' })

    shell.workspace.active.setSymbol('market-lab:AVAXUSDT')
    expect(onMarketChange).toHaveBeenLastCalledWith({ symbol: 'AVAXUSDT', timeframe: '240', interval: '4h' })
    shell.destroy()
  })

  it('locks equity sources to 1D timeframe and cleans up on abort', async () => {
    const stockShell = await createVelaWorkspaceShell({
      element: {},
      rows,
      source: { symbol: '600519', market: 'A股' },
    })
    expect(stockShell.workspace.options.timeframes).toEqual(['1D'])
    stockShell.destroy()

    state.ready = new Promise(() => {})
    const controller = new AbortController()
    const pending = createVelaWorkspaceShell({ element: {}, rows, source, signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})
