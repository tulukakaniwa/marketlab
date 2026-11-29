import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import TopBarCryptoControls from '../TopBarCryptoControls.vue'
import ChartStrategyBar from '../ChartStrategyBar.vue'
import PortfolioRotationDialog from '../PortfolioRotationDialog.vue'
import { CHART_STRATEGY_CATALOG } from '../../domain/strategy-planning/chartStrategyCatalog.js'
import { ROTATION_PRESETS } from '../../domain/strategy-planning/portfolioRotationPresets.js'

describe('M4 Workbench Components', () => {
  it('TopBarCryptoControls emits interval, custom pair, refresh & poll commands with provenance badges', async () => {
    const wrapper = mount(TopBarCryptoControls, {
      props: {
        activeInterval: '15m',
        presets: [{ symbol: 'BTCUSDT', label: 'Bitcoin' }],
        activeSymbol: 'BTCUSDT',
        feedState: { mode: 'fallback', fundingRate: 0.00012 },
        utcSession: { badgeLabel: '欧盘' },
        autoPoll: false,
        pollMs: 15000,
      },
    })
    expect(wrapper.text()).toContain('离线兜底')
    expect(wrapper.text()).toContain('欧盘')
    await wrapper
      .findAll('.tb-tf-btn')
      .find((b) => b.text() === '1h')
      .trigger('click')
    expect(wrapper.emitted('set-interval')).toEqual([['1h']])

    const input = wrapper.find('.tb-pair-input')
    await input.setValue('dogeusdt')
    await wrapper.find('.tb-pair-form').trigger('submit')
    expect(wrapper.emitted('load-crypto-pair') ?? wrapper.emitted('load-pair')).toEqual([['DOGEUSDT']])

    const pollBtn = wrapper.findAll('button').find((b) => b.text().includes('自动轮询'))
    expect(pollBtn.attributes('aria-pressed')).toBe('false')
    await pollBtn.trigger('click')
    expect(wrapper.emitted('toggle-auto-poll')).toHaveLength(1)

    // External activeSymbol change syncs pairInput unless input has focus
    await wrapper.setProps({ activeSymbol: 'ETHUSDT' })
    expect(input.element.value).toBe('ETHUSDT')

    await input.setValue('SOLUSDT')
    const attached = mount(TopBarCryptoControls, {
      attachTo: document.body,
      props: { activeInterval: '15m', presets: [{ symbol: 'BTCUSDT', label: 'Bitcoin' }], activeSymbol: 'BTCUSDT' },
    })
    const focusedInput = attached.find('.tb-pair-input')
    focusedInput.element.focus()
    await focusedInput.setValue('PEPEUSDT')
    await attached.setProps({ activeSymbol: 'ADAUSDT' })
    expect(focusedInput.element.value).toBe('PEPEUSDT')
    focusedInput.element.blur()
    await attached.setProps({ activeSymbol: 'ETHUSDT' })
    expect(focusedInput.element.value).toBe('ETHUSDT')
    attached.unmount()
  })

  it('ChartStrategyBar scopes intraday vs daily strategies and renders distinct HUD telemetry', () => {
    const dailyWrapper = mount(ChartStrategyBar, {
      props: { strategyId: 'off', catalog: CHART_STRATEGY_CATALOG, isIntraday: false },
    })
    expect(dailyWrapper.text()).toContain('结构低吸')
    expect(dailyWrapper.text()).not.toContain('插针狙击')

    const makeStrategy = (id, shortLabel, extraDiag = {}) => ({
      active: true,
      strategyId: id,
      shortLabel,
      claimClass: 'scenario-proxy',
      summary: { closedCount: 0, winRate: null, totalNetReturn: 0, profitFactor: null, maxDrawdown: 0 },
      diagnostics: { horizonBars: 12, ...extraDiag },
    })

    const hudTexts = [
      makeStrategy('intraday-pin-sniper', '插针狙击', { rungs: [{ limitPrice: 60000, weight: 0.25 }] }),
      makeStrategy('session-squeeze-breakout', '时段压缩突破', { slotImpliedVolQuantile: 0.18, slotVolumeRatio: 1.9 }),
      makeStrategy('intraday-lp-hybrid', '二阶收租+趋势', {
        mode: 'lp-carry',
        netCarryPerBar: 0.0004,
        curvatureBleedPerBar: 0.0002,
        carryToBleedRatio: 2.0,
      }),
    ].map((strategy) =>
      mount(ChartStrategyBar, {
        props: {
          strategyId: strategy.strategyId,
          catalog: CHART_STRATEGY_CATALOG,
          strategy,
          intradayHud: { firstPassageProb: 0.61 },
          isIntraday: true,
        },
      })
        .find('.csb-telemetry')
        .text(),
    )

    expect(new Set(hudTexts).size).toBe(3)
    expect(hudTexts[0]).toContain('w_1*')
    expect(hudTexts[0]).toContain('OU u(P)')
    expect(hudTexts[0]).toContain('cex-perp-mm')
    expect(hudTexts[2]).toContain('netCarry')
    expect(hudTexts[2]).toContain('精确Bregman流血')
    expect(hudTexts[2]).toContain('research-only')
  })

  it('PortfolioRotationDialog formats intraday ISO timestamps, Woodbury tail diagnostics, and trade side badges', async () => {
    const wrapper = mount(PortfolioRotationDialog, {
      props: {
        open: true,
        presets: ROTATION_PRESETS,
        presetId: 'crypto-intraday-15m',
        maxSlots: 5,
        useMakerLadder: true,
        result: {
          status: 'ready',
          startDate: '2026-10-23T00:00:00.000Z',
          endDate: '2026-10-25T12:45:00.000Z',
          maxSlots: 5,
          summary: {
            totalNetReturn: 0.052,
            benchmarkReturn: 0.015,
            cagr: 0.45,
            sharpe: 1.9,
            annualVol: 0.22,
            maxDrawdown: -0.02,
            calmar: 12,
            avgUtilization: 0.41,
            closedCount: 1,
            winRate: 1,
            profitFactor: Infinity,
            activeCount: 0,
          },
          woodburyDiagnostics: {
            enabled: true,
            status: 'ready',
            rank: 2,
            crashFrameCount: 4,
            tailFactorVarianceShare: 0.32,
            effectiveDiversificationRatio: 1.45,
            rerankedCount: 2,
            penaltyAppliedSymbols: ['SOLUSDT'],
            tailBetaMap: { ETHUSDT: 0.91, SOLUSDT: 1.38 },
          },
          equityCurve: [
            { date: '2026-10-23T00:00:00.000Z', equity: 1, benchmarkEquity: 1, utilization: 0 },
            { date: '2026-10-25T12:45:00.000Z', equity: 1.052, benchmarkEquity: 1.015, utilization: 0.4 },
          ],
          attribution: [{ symbol: 'ETHUSDT', trades: 1, wins: 1, netContribution: 0.052, active: false }],
          recentTrades: [
            {
              symbol: 'ETHUSDT',
              side: 'sell',
              legLabel: '压缩突破',
              entryDate: '2026-10-23T08:15:00.000Z',
              exitDate: '2026-10-23T11:30:00.000Z',
              heldSessions: 13,
              rawNetReturn: 0.052,
              reason: '目标止盈',
            },
          ],
        },
      },
    })

    expect(wrapper.text()).toContain('15m · 35040 bars/yr')
    expect(wrapper.text()).toContain('单期仓位利用率')
    expect(wrapper.text()).toContain('Woodbury')
    expect(wrapper.text()).toContain('SOLUSDT')
    expect(wrapper.text()).toContain('做空 SHORT')
    expect(wrapper.text()).toContain('10-23 08:15→10-23 11:30')
    expect(wrapper.text()).toContain('13bar')
    await wrapper.find('.pr-click-row').trigger('click')
    expect(wrapper.emitted('jump-symbol')).toEqual([['ETHUSDT']])

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    await wrapper.setProps({ open: false })
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })
})
