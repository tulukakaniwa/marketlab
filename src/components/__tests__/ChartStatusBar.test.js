import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import ChartStatusBar from '../ChartStatusBar.vue'
import FormulaDrawerContent from '../FormulaDrawerContent.vue'
import { useLabStore } from '../../stores/labStore.js'

describe('ChartStatusBar & FormulaDrawerContent v2 alignment', () => {
  it('seeds ParamPopover from live yangZhangAnnualVol and markPrice when scenario overrides are 0', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const lab = useLabStore()
    lab.data.applyRows(
      Array.from({ length: 40 }, (_, i) => {
        const base = 100 + Math.sin(i / 3) * 4
        return {
          date: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
          open: base - 1,
          high: base + 3,
          low: base - 3,
          close: base + 1,
          volume: 1000 + i * 10,
        }
      }),
      { id: 'test-btc', symbol: 'BTCUSDT', market: '加密', interval: '1d', label: 'BTCUSDT' },
    )
    lab.setInputField('entryPrice', 0)
    lab.setInputField('iv', 0)

    const wrapper = mount(ChartStatusBar, { global: { plugins: [pinia] } })
    const buttons = wrapper.findAll('button.csb-chip')
    await buttons[1].trigger('click')
    const ivInput = wrapper.find('.param-popover input[type="number"]')
    expect(Number(ivInput.element.value)).toBeGreaterThan(1)
    expect(wrapper.find('.pp-apply').attributes('disabled')).toBeUndefined()

    await buttons[0].trigger('click')
    const priceInput = wrapper.find('.param-popover input[type="number"]')
    expect(Number(priceInput.element.value)).toBeGreaterThan(50)
    expect(wrapper.find('.pp-apply').attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('displays longRatio for r_T and wave for ω in FormulaDrawerContent delta-band panel', () => {
    const wrapper = mount(FormulaDrawerContent, {
      props: {
        formulaId: 'delta-band',
        graph: {
          inputs: { entryPrice: 100, iv: 0.5, deltaSlope: 0.3, formulaHorizonSessions: 12 },
          deltaBands: {
            wave: 0.2145,
            longRatio: 2.3584,
            long: { low: 80, cost: 100, high: 235.84, curvatureAtEntry: -0.0042 },
            short: { low: 85, cost: 105, high: 210 },
          },
        },
        market: { markPrice: 100, yangZhangAnnualVol: 0.5 },
      },
    })
    const text = wrapper.text()
    expect(text).toContain('r_T')
    expect(text).toContain('2.3584')
    expect(text).toContain('ω')
    expect(text).toContain('0.2145')
  })
})
