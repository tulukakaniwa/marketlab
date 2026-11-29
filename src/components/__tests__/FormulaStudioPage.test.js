import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FormulaStudioPage from '../formula-studio/FormulaStudioPage.vue'
import { useLabStore } from '../../stores/labStore.js'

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

describe('FormulaStudioPage real-data studio binding & B7 determinism', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, text: async () => '' })),
    )
  })

  it('binds to labStore real rows, steps cleanly at tail, tunes ivDelta, and resets byte-identically', async () => {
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
    expect(root.text()).toMatch(/GetDelta[\s\S]*\d/)
    expect(root.text()).toMatch(/V\(P\)[\s\S]*\d/)
    expect(root.text()).toMatch(/V''\(P\)[\s\S]*-\d/)

    const beforeStep = root.text()
    const stepBtn = wrapper.findAll('button').find((b) => /单步|Step/i.test(b.text()))
    expect(stepBtn).toBeDefined()
    await stepBtn.trigger('click')
    await wrapper.vm.$nextTick()
    const afterStep = root.text()
    expect(afterStep).not.toBe(beforeStep)
    expect(afterStep).toMatch(/0\.68/)
    expect(afterStep).toMatch(/√P|FirstPassage|首次穿越/i)

    const preTuneText = root.text()
    const firstSlider = wrapper.find('input[type="range"]')
    await firstSlider.setValue('0.9')
    await wrapper.vm.$nextTick()
    expect(root.text()).not.toBe(preTuneText)

    const resetBtn = wrapper.findAll('button').find((b) => /重置/i.test(b.text()))
    expect(resetBtn).toBeDefined()
    await resetBtn.trigger('click')
    await wrapper.vm.$nextTick()
    expect(root.text()).toBe(preTuneText)

    wrapper.unmount()
  })
})
