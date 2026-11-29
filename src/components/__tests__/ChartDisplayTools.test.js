import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import ChartDisplayTools from '../ChartDisplayTools.vue'

describe('ChartDisplayTools', () => {
  it('直接显示成交量、筹码、研究价位和主图对数状态并发出切换命令', async () => {
    const wrapper = mount(ChartDisplayTools, {
      props: { overlays: { volume: true, stockChipProfile: false, impactReferenceMap: true } },
    })

    const buttons = wrapper.findAll('button')
    expect(wrapper.text()).toContain('成交量')
    expect(wrapper.text()).toContain('筹码')
    expect(wrapper.text()).toContain('GetDelta 价格带')
    expect(wrapper.text()).toContain('主图 Log')
    expect(wrapper.text()).not.toContain('滤波参考')
    expect(wrapper.text()).not.toContain('统计中心')
    expect(buttons[0].attributes('aria-pressed')).toBe('true')
    expect(buttons[1].attributes('aria-pressed')).toBe('false')

    await buttons[0].trigger('click')
    await buttons[1].trigger('click')
    expect(wrapper.emitted('set-overlay')).toEqual([
      ['volume', false],
      ['stockChipProfile', true],
    ])
  })

  it('窄屏禁用筹码但保留成交量开关', async () => {
    const wrapper = mount(ChartDisplayTools, {
      props: {
        overlays: { volume: true, stockChipProfile: true },
        chipAvailable: false,
      },
    })
    const buttons = wrapper.findAll('button')
    expect(buttons[1].attributes()).toHaveProperty('disabled')
    await buttons[1].trigger('click')
    expect(wrapper.emitted('set-overlay')).toBeUndefined()
  })

  it('等待图表准备后才发出研究价位与日内工具切换命令', async () => {
    const overlays = {
      impactReferenceMap: true,
      costBand: true,
      sessionVwap: true,
      funding8hVwap: true,
      volBand: true,
      makerLadder: true,
      resonanceOverlay: true,
    }
    const wrapper = mount(ChartDisplayTools, { props: { overlays, ready: false } })
    const button = wrapper.findAll('button').find((item) => item.text() === '研究价位')
    expect(button.attributes('aria-pressed')).toBe('true')
    await button.trigger('click')
    expect(wrapper.emitted('set-overlay')).toBeUndefined()
    await wrapper.setProps({ ready: true })
    await button.trigger('click')
    expect(wrapper.emitted('set-overlay')).toEqual([['impactReferenceMap', false]])
    const costBtn = wrapper.findAll('button').find((item) => item.text() === '成本锚 N_eff')
    expect(costBtn.attributes('aria-pressed')).toBe('true')
    await costBtn.trigger('click')
    expect(wrapper.emitted('set-overlay').at(-1)).toEqual(['costBand', false])
    const ladderBtn = wrapper.findAll('button').find((item) => item.text() === '√P 限价梯队')
    expect(ladderBtn.attributes('title')).not.toContain('25%')
    await ladderBtn.trigger('click')
    expect(wrapper.emitted('set-overlay').at(-1)).toEqual(['makerLadder', false])
  })
})
