import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import FormulaPrdSection from '../FormulaPrdSection.vue'
import { evaluateAllFormulaPrds } from '../../domain/formula-research/formulaPrdCatalog.js'

describe('FormulaPrdSection', () => {
  it('maps order-plan to conditional-ladder-weights and resets sticky pill selection on activeFormulaId change', async () => {
    const formulaPrds = evaluateAllFormulaPrds({
      markPrice: 100,
      costAnchor: 102,
      yangZhangAnnualVol: 0.65,
      barsPerYear: 365,
      nEff: 32,
      ladderRungs: [
        { price: 98, weight: 0.6 },
        { price: 95, weight: 0.4 },
      ],
    })

    const wrapper = mount(FormulaPrdSection, {
      props: { formulaPrds, activeFormulaId: 'order-plan' },
    })

    expect(wrapper.find('.cd-head-row').text()).toContain('路径条件期望最优挂单权重')
    expect(wrapper.text()).toContain('背景：')
    expect(wrapper.text()).toContain('主体 vs 对手盘：')

    const deltaPill = wrapper.findAll('.cd-prd-pill').find((b) => b.text().includes('指数GetDelta'))
    expect(deltaPill).toBeTruthy()
    await deltaPill.trigger('click')
    expect(wrapper.find('.cd-head-row').text()).toContain('指数GetDelta 价格带与逆映射')

    await wrapper.setProps({ activeFormulaId: 'mean-reversion' })
    expect(wrapper.find('.cd-head-row').text()).toContain('正交漂移分解与伪回归过滤')

    await wrapper.setProps({ activeFormulaId: 'order-plan' })
    expect(wrapper.find('.cd-head-row').text()).toContain('路径条件期望最优挂单权重')

    const evalText = wrapper.find('.cd-prd-eval').text()
    expect(evalText).not.toContain('undefined')
    expect(evalText).toContain('实时边际：')
    expect(evalText).toContain('有效档位=2/2')

    const perspBtns = wrapper.findAll('[data-perspective-toggle] button')
    expect(perspBtns.length).toBeGreaterThanOrEqual(2)
    await perspBtns[1].trigger('click')
    expect(wrapper.emitted('set-perspective')).toEqual([['conditional-ladder-weights', 'toxic-flow-attacker']])
  })
})
