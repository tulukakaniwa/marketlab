import fs from 'node:fs'
import path from 'node:path'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import FormulaStudioPage from '../formula-studio/FormulaStudioPage.vue'
import { useLabStore } from '../../stores/labStore.js'

const INTRADAY_DIR = path.resolve(process.cwd(), 'public/data/crypto-intraday')

function seedRows(count = 60, intervalMinutes = 15) {
  const start = Date.UTC(2026, 2, 1, 0, 0, 0)
  return Array.from({ length: count }, (_, i) => {
    const ts = start + i * intervalMinutes * 60_000
    const close = 90000 * (1 + Math.sin(i * 0.25) * 0.015)
    return {
      date: new Date(ts).toISOString(),
      timestamp: ts,
      open: close * 0.999,
      high: close * 1.003,
      low: close * 0.996,
      close,
      volume: 120 + (i % 8) * 20,
    }
  })
}

async function flushPromises() {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve()
  }
}

describe('FormulaStudioPage Tactical 3D Sandbox, Ghost/Shock/Bookmarks & Blueprint Write-Back', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, text: async () => '' })),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('renders background/designIntent/reflection, locks Ghost comparison, runs shock presets & commits blueprint back to labStore', async () => {
    const store = useLabStore()
    store.importText(
      [
        'date,open,high,low,close,volume',
        ...seedRows(60).map((r) => `${r.date},${r.open},${r.high},${r.low},${r.close},${r.volume}`),
      ].join('\n'),
      'BTCUSDT 15m',
      { id: 'crypto-BTCUSDT-15m', symbol: 'BTCUSDT', market: '加密', interval: '15m' },
    )

    const wrapper = mount(FormulaStudioPage)
    await wrapper.vm.$nextTick()

    const root = wrapper.find('[data-formula-studio]')
    expect(root.exists()).toBe(true)
    expect(wrapper.find('canvas').exists()).toBe(true)
    expect(wrapper.find('.fs-webgl-fallback').exists()).toBe(true)
    expect(root.text()).toContain('使用背景')
    expect(root.text()).toContain('设计意图')
    expect(root.text()).toContain('思考与反思')
    expect(root.text()).toMatch(/GetDelta[\s\S]*\d/)
    expect(root.text()).toMatch(/V\(P\)[\s\S]*\d/)
    expect(root.text()).toMatch(/V''\(P\)[\s\S]*-\d/)
    expect(wrapper.findAll('svg.fs-slice-svg').length).toBe(2)

    // Lock Ghost reference ("Ghost Car"), apply wind-tunnel shock, verify live Ghost deltas
    const ghostBtn = wrapper.find('.fs-ghost-btn')
    expect(ghostBtn.exists()).toBe(true)
    await ghostBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-ghost-comparison]').exists()).toBe(true)

    const shockBtn = wrapper.findAll('.fs-shock-btn').find((b) => b.text().includes('+50%'))
    expect(shockBtn).toBeDefined()
    await shockBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-ghost-comparison]').text()).toMatch(/Δ带宽:\s*\+\d/)

    const resetBtn = wrapper.find('button.fs-reset-btn')
    await resetBtn.trigger('click')
    await wrapper.vm.$nextTick()

    // Jump to a tactical bookmark and commit blueprint back to labStore
    const bmBtns = wrapper.findAll('.fs-bookmark-btn')
    expect(bmBtns.length).toBeGreaterThanOrEqual(2)
    await bmBtns[0].trigger('click')
    await wrapper.vm.$nextTick()

    const applyAndReturnBtn = wrapper.findAll('button.fs-commit-btn').find((b) => b.text().includes('应用到主图'))
    expect(applyAndReturnBtn).toBeDefined()
    await applyAndReturnBtn.trigger('click')
    await wrapper.vm.$nextTick()

    expect(store.input.ivSource).toBe('manual')
    expect(store.input.deltaBandMode).toBe('manual')
    expect(store.input.iv).toBeGreaterThan(0)
    expect(store.chartOverlays.priceBands).toBe(true)
    expect(store.chartOverlays.makerLadder).toBe(true)
    expect(wrapper.emitted('back')).toHaveLength(1)

    wrapper.unmount()
  })

  it('switches 3 tactical scenes, surfaceMode, camera presets/ortho, Woodbury telemetry & continuous playback', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const str = String(url)
        const idx = str.indexOf('/data/crypto-intraday/')
        if (idx >= 0) {
          const filename = str.slice(idx + '/data/crypto-intraday/'.length)
          const filePath = path.join(INTRADAY_DIR, filename)
          if (fs.existsSync(filePath)) {
            return { ok: true, text: async () => fs.readFileSync(filePath, 'utf8') }
          }
        }
        return { ok: false, text: async () => '' }
      }),
    )

    const btcPayload = JSON.parse(fs.readFileSync(path.join(INTRADAY_DIR, 'BTCUSDT-15m.json'), 'utf8'))
    const store = useLabStore()
    store.importText(
      [
        'date,open,high,low,close,volume',
        ...btcPayload.bars.slice(-90).map((r) => `${r.date},${r.open},${r.high},${r.low},${r.close},${r.volume}`),
      ].join('\n'),
      'BTCUSDT 15m',
      { id: 'crypto-BTCUSDT-15m', symbol: 'BTCUSDT', market: '加密', interval: '15m' },
    )

    const wrapper = mount(FormulaStudioPage)
    await flushPromises()
    await wrapper.vm.$nextTick()

    const text = wrapper.text()
    expect(text).toMatch(/M=\d+\s*·\s*k=[123]/)
    expect(text).toMatch(/有效分散度[\s\S]*\d+\.\d{2}x/)

    const sceneButtons = wrapper.findAll('.fs-scene-group button')
    expect(sceneButtons.length).toBe(3)
    expect(sceneButtons[0].text()).toContain('阵地与弹道')
    expect(sceneButtons[0].classes()).toContain('active')
    await sceneButtons[1].trigger('click')
    await wrapper.vm.$nextTick()
    expect(sceneButtons[1].classes()).toContain('active')
    await sceneButtons[2].trigger('click')
    await wrapper.vm.$nextTick()
    expect(sceneButtons[2].classes()).toContain('active')
    await sceneButtons[0].trigger('click')
    await wrapper.vm.$nextTick()

    const orthoBtn = wrapper.findAll('.fs-cam-bar button').find((b) => /正交|透视|Ortho|Persp/i.test(b.text()))
    expect(orthoBtn.attributes('aria-pressed')).toBe('false')
    await orthoBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(orthoBtn.attributes('aria-pressed')).toBe('true')

    const scrubber = wrapper.find('input.fs-scrubber')
    await scrubber.setValue('30')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toMatch(/Bar 31 \/ 90/)

    const playBtn = wrapper.findAll('.fs-transport button').find((b) => /播放/.test(b.text()))
    await playBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.fs-transport').text()).toContain('暂停')
    vi.advanceTimersByTime(600)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toMatch(/Bar 31 \/ 90/)

    wrapper.unmount()
  })
})
