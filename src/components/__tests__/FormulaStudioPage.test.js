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
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve()
  }
}

describe('FormulaStudioPage WebGL Studio binding, 3-scene & PRD polarity determinism', () => {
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

  it('binds to labStore real rows, renders jsdom no-WebGL fallback, switches PRD perspective, tunes & resets byte-identically', async () => {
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
    expect(root.text()).toMatch(/GetDelta[\s\S]*\d/)
    expect(root.text()).toMatch(/V\(P\)[\s\S]*\d/)
    expect(root.text()).toMatch(/V''\(P\)[\s\S]*-\d/)
    expect(root.text()).toMatch(/背景/)
    expect(root.text()).toMatch(/主体|对手盘/)

    const beforeStep = root.text()
    const stepBtn = wrapper.findAll('button').find((b) => /单步|Step/i.test(b.text()))
    expect(stepBtn).toBeDefined()
    await stepBtn.trigger('click')
    await wrapper.vm.$nextTick()
    const afterStep = root.text()
    expect(afterStep).not.toBe(beforeStep)
    expect(afterStep).toMatch(/0\.68/)
    expect(afterStep).toMatch(/√P|OU|吸收壁/i)

    const perspBtns = wrapper.findAll('[data-perspective-toggle] button')
    expect(perspBtns.length).toBeGreaterThanOrEqual(2)
    expect(perspBtns[0].attributes('aria-pressed')).toBe('true')
    await perspBtns[1].trigger('click')
    await wrapper.vm.$nextTick()
    expect(perspBtns[1].attributes('aria-pressed')).toBe('true')

    const preTuneText = root.text()
    const firstSlider = wrapper.find('.fs-sliders input[type="range"]')
    await firstSlider.setValue('0.9')
    await wrapper.vm.$nextTick()
    expect(root.text()).not.toBe(preTuneText)

    const resetBtn = wrapper.find('button.fs-reset-btn')
    expect(resetBtn.exists()).toBe(true)
    await resetBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(root.text()).toBe(preTuneText)

    wrapper.unmount()
  })

  it('switches scenes, surfaceMode, camera presets/ortho, loads Woodbury ready telemetry & toggles playback', async () => {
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
    expect(sceneButtons[0].classes()).toContain('active')
    await sceneButtons[1].trigger('click')
    await wrapper.vm.$nextTick()
    expect(sceneButtons[1].classes()).toContain('active')
    await sceneButtons[2].trigger('click')
    await wrapper.vm.$nextTick()
    expect(sceneButtons[2].classes()).toContain('active')
    await sceneButtons[0].trigger('click')
    await wrapper.vm.$nextTick()

    const modeButtons = wrapper.findAll('.fs-mode-group button')
    expect(modeButtons.length).toBe(3)
    expect(modeButtons[0].classes()).toContain('active')
    await modeButtons[1].trigger('click')
    await wrapper.vm.$nextTick()
    expect(modeButtons[1].classes()).toContain('active')
    await modeButtons[2].trigger('click')
    await wrapper.vm.$nextTick()
    expect(modeButtons[2].classes()).toContain('active')
    await modeButtons[0].trigger('click')
    await wrapper.vm.$nextTick()

    const orthoBtn = wrapper.findAll('.fs-cam-bar button').find((b) => /正交|透视|Ortho|Persp/i.test(b.text()))
    expect(orthoBtn).toBeDefined()
    expect(orthoBtn.attributes('aria-pressed')).toBe('false')
    await orthoBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(orthoBtn.attributes('aria-pressed')).toBe('true')

    const baselineText = wrapper.text()
    const sliders = wrapper.findAll('.fs-sliders input[type="range"]')
    expect(sliders.length).toBe(6)
    await sliders[1].setValue('0.25')
    await sliders[2].setValue('12')
    await sliders[3].setValue('0.75')
    await sliders[4].setValue('0.002')
    await sliders[5].setValue('0.001')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toBe(baselineText)

    const resetBtn = wrapper.find('button.fs-reset-btn')
    await resetBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toBe(baselineText)

    const scrubber = wrapper.find('input.fs-scrubber')
    await scrubber.setValue('30')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toMatch(/Bar 31 \/ 90/)

    const playBtn = wrapper.findAll('.fs-transport button').find((b) => /播放/.test(b.text()))
    expect(playBtn).toBeDefined()
    await playBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.fs-transport').text()).toContain('暂停')
    vi.advanceTimersByTime(600)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toMatch(/Bar 31 \/ 90/)

    const pauseBtn = wrapper.findAll('.fs-transport button').find((b) => /暂停/.test(b.text()))
    await pauseBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.fs-transport').text()).toContain('播放')

    wrapper.unmount()
  })
})
