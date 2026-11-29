import { defineComponent, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App.vue'
import { useLabStore } from '../../stores/labStore.js'

vi.mock('../../composables/useBreakpoint.js', () => ({ useBreakpoint: () => ({ isCompact: ref(false) }) }))

function createBinanceOrFailFetch() {
  const t0 = Date.UTC(2026, 9, 23, 0, 0)
  return async (url) => {
    const raw = String(url)
    if (raw.includes('FOOBARUSDT') || raw.includes('crypto-intraday/manifest.json')) {
      return { ok: false, status: 404, json: async () => ({}) }
    }
    if (raw.includes('data-api.binance.vision') && (raw.includes('BTCUSDT') || raw.includes('ETHUSDT'))) {
      const base = raw.includes('ETHUSDT') ? 2600 : 68000
      return {
        ok: true,
        status: 200,
        json: async () =>
          Array.from({ length: 40 }, (_, i) => {
            const ts = t0 + i * 900_000
            const p = base + Math.sin(i / 4) * (base * 0.004)
            return [ts, String(p), String(p * 1.002), String(p * 0.998), String(p), '250', ts + 899_999, '10']
          }),
      }
    }
    if (raw.includes('premiumIndex')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          markPrice: '68050',
          indexPrice: '68030',
          lastFundingRate: '0.0001',
          nextFundingTime: t0 + 28_800_000,
        }),
      }
    }
    if (raw.includes('fundingRate')) return { ok: true, status: 200, json: async () => [] }
    if (raw.includes('fapi/v1/klines')) {
      return { ok: true, status: 200, json: async () => [[t0, '68000', '68100', '67900', '68040', '100']] }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }
}

function mountAppForRotation(pinia) {
  const RotationStub = defineComponent({
    name: 'PortfolioRotationDialog',
    props: { open: Boolean, presetId: { type: String, default: 'all' } },
    emits: ['close', 'select-preset', 'jump-symbol'],
    template: `
      <div v-if="open" data-test="rotation-dialog">
        <button data-test="preset-15m" @click="$emit('select-preset', 'crypto-intraday-15m')">15m</button>
        <button data-test="jump-600519" @click="$emit('jump-symbol', '600519')">600519</button>
        <button data-test="jump-foobar" @click="$emit('jump-symbol', 'FOOBARUSDT')">FOOBARUSDT</button>
        <button data-test="jump-eth" @click="$emit('jump-symbol', 'ETHUSDT')">ETHUSDT</button>
      </div>
    `,
  })

  return mount(App, {
    global: {
      plugins: [pinia],
      stubs: {
        TopBar: { template: '<button data-test="open-rot" @click="$emit(\'open-portfolio-rotation\')">轮动</button>' },
        ChartWorkspace: { template: '<div data-test="chart-ws" />' },
        LeftPanel: true,
        RightPanel: true,
        RecommendedPoolPage: true,
        EthDecisionReplay: true,
        AlignedImpactChart: true,
        MarketImpactResearchDialog: true,
        PortfolioRotationDialog: RotationStub,
      },
    },
  })
}

describe('App.vue jumpToRotationSymbol async safety (Probe 1e & Probe 1f)', () => {
  const origFetch = globalThis.fetch

  beforeEach(() => {
    window.localStorage?.clear()
    globalThis.fetch = createBinanceOrFailFetch()
  })

  afterEach(() => {
    globalThis.fetch = origFetch
    vi.restoreAllMocks()
  })

  it('Probe 1e: promotes lp-carry-hybrid after async selectSample resolves when jumping from intraday pin-sniper to 600519', async () => {
    const pinia = createPinia()
    const wrapper = mountAppForRotation(pinia)
    const lab = useLabStore(pinia)

    try {
      await vi.waitFor(() => expect(lab.source?.symbol).toBe('BTCUSDT'))
      expect(lab.activeInterval).toBe('15m')
      lab.setChartStrategy('intraday-pin-sniper')
      expect(lab.chartStrategyId).toBe('intraday-pin-sniper')

      await wrapper.get('[data-test="open-rot"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-test="jump-600519"]').trigger('click')
      await vi.waitFor(() => expect(lab.source?.symbol).toBe('600519'))
      await flushPromises()

      expect(lab.activeInterval).toBe('1d')
      expect(lab.chartStrategyId).toBe('lp-carry-hybrid')
      expect(lab.chartStrategy.strategyId).toBe('lp-carry-hybrid')
    } finally {
      wrapper.unmount()
    }
  })

  it('Probe 1f: does not leak intraday-lp-hybrid onto 600519 1d when crypto rotation jump fails, and promotes on valid jump', async () => {
    const pinia = createPinia()
    const wrapper = mountAppForRotation(pinia)
    const lab = useLabStore(pinia)

    try {
      await vi.waitFor(() => expect(lab.source?.symbol).toBe('BTCUSDT'))
      const moutai = lab.marketSamples.find((s) => s.symbol === '600519')
      await lab.selectSample(moutai)
      lab.setChartStrategy('off')
      expect(lab.source?.symbol).toBe('600519')
      expect(lab.activeInterval).toBe('1d')
      expect(lab.chartStrategyId).toBe('off')

      await wrapper.get('[data-test="open-rot"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-test="preset-15m"]').trigger('click')
      await wrapper.get('[data-test="jump-foobar"]').trigger('click')
      await vi.waitFor(() => expect(lab.loading).toBe(false))
      await flushPromises()

      expect(lab.source?.symbol).toBe('600519')
      expect(lab.activeInterval).toBe('1d')
      expect(lab.chartStrategyId).toBe('off')
      expect(lab.chartStrategy.strategyId).toBe('off')

      // Valid crypto jump promotes intraday-lp-hybrid only after load succeeds
      await wrapper.get('[data-test="open-rot"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-test="jump-eth"]').trigger('click')
      await vi.waitFor(() => expect(lab.source?.symbol).toBe('ETHUSDT'))
      await flushPromises()

      expect(lab.activeInterval).toBe('15m')
      expect(lab.chartStrategyId).toBe('intraday-lp-hybrid')
      expect(lab.chartStrategy.strategyId).toBe('intraday-lp-hybrid')
    } finally {
      wrapper.unmount()
    }
  })
})
