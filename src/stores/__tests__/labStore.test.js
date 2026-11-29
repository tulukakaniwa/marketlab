import { setActivePinia, createPinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useLabStore } from '../labStore.js'

describe('useLabStore（v3 重写后契约）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear()
    }
  })

  it('初始 input 默认值正确', () => {
    const lab = useLabStore()
    expect(lab.input.holdingDays).toBeUndefined()
    expect(lab.input.deltaSlope).toBe(0.3)
    expect(lab.input.exitTargetReturn).toBe(0)
    expect(lab.input.replayFeeRate).toBeNull()
    expect(lab.input.targetReturn).toBeUndefined()
    expect(lab.input.feeIncomeQuote).toBeNull()
    expect(lab.featureFlags.replayAccount).toBe(false)
    expect(lab.featureFlags.replayAutoProfile).toBe(false)
    expect(lab.input.tradingDaysPerYear).toBeUndefined()
    expect(lab.effectiveTdpy).toBeNull()
    expect(lab.tdpyMeta).toEqual({ value: null, basis: 'missing-input', label: '待识别' })
    expect(lab.input.pathUsesScenarioInputs).toBe(false)
    expect(typeof lab.setPathUsesScenarioInputs).toBe('function')
  })

  it('只通过显式命令启用历史路径期权情景，并严格归一化布尔值', () => {
    const lab = useLabStore()
    lab.setPathUsesScenarioInputs(true)
    expect(lab.input.pathUsesScenarioInputs).toBe(true)
    lab.setPathUsesScenarioInputs('true')
    expect(lab.input.pathUsesScenarioInputs).toBe(false)
  })

  it('importText 解析 CSV 并触发输入回填', async () => {
    const lab = useLabStore()
    const csv = [
      'date,open,high,low,close,volume',
      ...Array.from({ length: 60 }, (_, i) => {
        const close = 100 + i * 0.5
        return `2024-01-${String(i + 1).padStart(2, '0')},${close},${close + 1},${close - 1},${close},1000`
      }),
    ].join('\n')
    lab.importText(csv, '测试集')
    await new Promise((r) => setTimeout(r, 50))
    expect(lab.rows.length).toBeGreaterThan(0)
    expect(lab.market).toBeNull()
    expect(lab.tdpyMeta.basis).toBe('missing-input')
    lab.setTdpyOverride('测试集', 252)
    await new Promise((r) => setTimeout(r, 0))
    expect(lab.tdpyMeta.basis).toBe('explicit-override')
    expect(lab.tdpyMeta.inferredBasis).toBe('missing-input')
    lab.setCursorIndex(lab.cursor)
    expect(lab.input.entryPrice).toBeGreaterThan(0)
    expect(lab.input.iv).toBeGreaterThanOrEqual(0)
  })

  it('观察日期限制市场态和回放只使用当日前数据', async () => {
    const lab = useLabStore()
    const csv = [
      'date,open,high,low,close,volume',
      ...Array.from({ length: 90 }, (_, i) => {
        const close = 100 + i
        const date = new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10)
        return `${date},${close},${close + 1},${close - 1},${close},1000`
      }),
    ].join('\n')
    lab.importText(csv, '观察日期测试')
    await new Promise((r) => setTimeout(r, 50))
    lab.setTdpyOverride('观察日期测试', 252)
    lab.setObservationDate('2024-01-30')
    expect(lab.cursor).toBe(29)
    expect(lab.activeRows).toHaveLength(30)
    expect(lab.market.markPrice).toBe(129)
    expect(lab.observationDate).toBe('2024-01-30')
    expect(lab.observationDates['观察日期测试']).toBe('2024-01-30')
    lab.useLatestObservation()
    expect(lab.cursor).toBe(89)
    expect(lab.activeRows).toHaveLength(90)
  })

  it('hover 公式行按 K 线日期关联，路径错序或缺日时不回退最新值', async () => {
    const lab = useLabStore()
    lab.importText(
      [
        'date,open,high,low,close,volume',
        '2024-01-01,10,11,9,10,100',
        '2024-01-02,11,12,10,11,100',
        '2024-01-03,12,13,11,12,100',
      ].join('\n'),
      'hover-date-join',
    )
    await new Promise((resolve) => setTimeout(resolve, 20))

    lab.formulaPath.reverse()
    lab.setHoverIndex(0)
    expect(lab.hoverFormulaRow?.date).toBe('2024-01-01')

    const first = lab.formulaPath.findIndex((row) => row.date === '2024-01-02')
    lab.formulaPath.splice(first, 1)
    lab.setHoverIndex(1)
    expect(lab.hoverFormulaRow).toBeNull()
  })

  it('观察日期按数据源隔离，避免不同用户样本串时间', async () => {
    const lab = useLabStore()
    const csvA = [
      'date,open,high,low,close,volume',
      '2024-01-01,10,11,9,10,100',
      '2024-01-02,11,12,10,11,100',
      '2024-01-03,12,13,11,12,100',
    ].join('\n')
    const csvB = [
      'date,open,high,low,close,volume',
      '2025-02-01,20,21,19,20,100',
      '2025-02-02,21,22,20,21,100',
      '2025-02-03,22,23,21,22,100',
    ].join('\n')
    lab.importText(csvA, '用户A样本')
    await new Promise((r) => setTimeout(r, 20))
    lab.setObservationDate('2024-01-02')
    expect(lab.observationDate).toBe('2024-01-02')
    lab.importText(csvB, '用户B样本')
    await new Promise((r) => setTimeout(r, 20))
    expect(lab.observationDate).toBe('2025-02-03')
    lab.setObservationDate('2025-02-02')
    lab.importText(csvA, '用户A样本')
    await new Promise((r) => setTimeout(r, 20))
    expect(lab.observationDate).toBe('2024-01-02')
  })

  it('A3 回归：tdpy 切换不污染缓存', () => {
    const lab = useLabStore()
    const csv = [
      'date,open,high,low,close,volume',
      ...Array.from({ length: 80 }, (_, i) => {
        const close = 100 + Math.sin(i / 5) * 3
        return `2024-01-${String((i % 28) + 1).padStart(2, '0')},${close},${close + 0.5},${close - 0.5},${close},1000`
      }),
    ].join('\n')
    lab.importText(csv, '测试集')
    // 'TEST' 走美股 252，覆盖为 365 触发不同结果
    lab.source = { ...lab.source, symbol: 'TEST' }
    const v1 = lab.market.annualVol
    lab.setTdpyOverride('TEST', 365)
    const v2 = lab.market.annualVol
    expect(v1).not.toBeCloseTo(v2, 4)
  })

  it('effectiveTdpy 默认按 source 自动判断', () => {
    const lab = useLabStore()
    lab.source = { id: 'x', symbol: 'BTCUSDT', label: 'BTC', url: '' }
    expect(lab.tdpyMeta.basis).toBe('crypto')
    expect(lab.effectiveTdpy).toBe(365)

    lab.source = { id: 'y', symbol: 'AAPL', market: '美股', label: 'AAPL', url: '' }
    expect(lab.tdpyMeta.basis).toBe('us')
    expect(lab.effectiveTdpy).toBe(252)
  })

  it('用户覆盖优先于自动判断，且 per-symbol 隔离', () => {
    const lab = useLabStore()
    lab.source = { id: 'a', symbol: 'AAPL', market: '美股', label: 'AAPL', url: '' }
    lab.setTdpyOverride('AAPL', 365)
    expect(lab.effectiveTdpy).toBe(365)
    expect(lab.tdpyMeta.basis).toBe('explicit-override')
    expect(lab.tdpyMeta.inferredBasis).toBe('us')

    lab.source = { id: 'b', symbol: 'BTCUSDT', label: 'BTC', url: '' }
    expect(lab.effectiveTdpy).toBe(365)
    lab.setTdpyOverride('BTCUSDT', 252)
    expect(lab.effectiveTdpy).toBe(252)

    lab.source = { id: 'a', symbol: 'AAPL', market: '美股', label: 'AAPL', url: '' }
    expect(lab.effectiveTdpy).toBe(365)

    lab.clearTdpyOverride('AAPL')
    expect(lab.effectiveTdpy).toBe(252)
  })

  it('chartOverlays 单字段切换生效', () => {
    const lab = useLabStore()
    expect(lab.chartOverlays.greeksPane).toBe(false)
    lab.setChartOverlay('greeksPane', true)
    expect(lab.chartOverlays.greeksPane).toBe(true)
    lab.setChartOverlay('unknown-layer', true)
    expect(lab.chartOverlays['unknown-layer']).toBeUndefined()
  })

  it('setLeftPanelW / setRightPanelW 在合法范围内生效', () => {
    const lab = useLabStore()
    lab.setLeftPanelW(320)
    expect(lab.leftPanelW).toBe(320)
    lab.setRightPanelW(280)
    expect(lab.rightPanelW).toBe(280)
  })

  it('面板宽度 clamp 上下限', () => {
    const lab = useLabStore()
    lab.setLeftPanelW(50) // 下限 200
    expect(lab.leftPanelW).toBe(200)
    lab.setLeftPanelW(999) // 上限 360，给主图保留阅读面积
    expect(lab.leftPanelW).toBe(360)
    lab.setRightPanelW(50) // 下限 200
    expect(lab.rightPanelW).toBe(200)
    lab.setRightPanelW(999) // 上限 300
    expect(lab.rightPanelW).toBe(300)
    lab.resetLeftPanelW()
    expect(lab.leftPanelW).toBe(280)
    lab.resetRightPanelW()
    expect(lab.rightPanelW).toBe(240)
  })

  it('scales effectiveBarsPerYear and GetDelta/formulaPath on intraday crypto while keeping effectiveTdpy compatible', async () => {
    const lab = useLabStore()
    const startMs = Date.UTC(2026, 9, 23, 0, 0)
    const csv1h = [
      'date,open,high,low,close,volume',
      ...Array.from({ length: 48 }, (_, i) => {
        const dt = new Date(startMs + i * 3_600_000).toISOString()
        const close = 0.25 + Math.sin(i / 4) * 0.015
        return `${dt},${close},${close + 0.004},${close - 0.004},${close},10000`
      }),
    ].join('\n')

    lab.importText(csv1h, 'DOGE-1h')
    await new Promise((r) => setTimeout(r, 20))
    lab.source = {
      ...lab.source,
      id: 'crypto-DOGEUSDT-1h',
      symbol: 'DOGEUSDT',
      market: '加密',
      interval: '1h',
    }
    await new Promise((r) => setTimeout(r, 20))

    expect(lab.effectiveTdpy).toBe(365)
    expect(lab.activeInterval).toBe('1h')
    expect(lab.effectiveBarsPerYear).toBe(8760)
    expect(lab.market.tradingDaysPerYear).toBe(8760)
    expect(lab.formulaPath.at(-1)?.date).toBe(lab.rows.at(-1).date)

    lab.setCursorIndex(lab.rows.length - 1)
    expect(lab.input.entryPrice).toBeGreaterThan(0)
    expect(lab.input.entryPrice).toBe(Number(lab.market.markPrice.toFixed(6)))

    // Observation date lookup supports ISO timestamps and clamps past-end dates to tail
    const targetIso = lab.rows[20].date
    lab.setObservationDate(targetIso)
    expect(lab.cursor).toBe(20)
    lab.setObservationDate('2099-01-01T00:00:00.000Z')
    expect(lab.cursor).toBe(lab.rows.length - 1)
  })

  it('forwards live perp fields without overloading spot markPrice, exposes intraday HUD/overlays, and preserves sub-cent precision', async () => {
    const lab = useLabStore()
    const t0 = Date.UTC(2026, 9, 23, 0, 0)
    const fetchMock = async (url) => {
      if (url.includes('data-api.binance.vision')) {
        return {
          ok: true,
          status: 200,
          json: async () =>
            Array.from({ length: 24 }, (_, i) => {
              const ts = t0 + i * 900_000
              const p = 0.000012 * (1 + Math.sin(i / 3) * 0.03)
              return [
                ts,
                String(p * 0.99),
                String(p * 1.02),
                String(p * 0.98),
                String(p),
                '1000000',
                ts + 899_999,
                '12',
              ]
            }),
        }
      }
      if (url.includes('premiumIndex')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            markPrice: '0.0000121',
            indexPrice: '0.0000120',
            lastFundingRate: '0.00015',
            nextFundingTime: t0 + 28_800_000,
          }),
        }
      }
      if (url.includes('fundingRate')) return { ok: true, status: 200, json: async () => [] }
      if (url.includes('fapi/v1/klines')) {
        return {
          ok: true,
          status: 200,
          json: async () => [[t0, '0.0000120', '0.0000122', '0.0000119', '0.0000121', '500000']],
        }
      }
      return { ok: false, status: 404, json: async () => ({}) }
    }
    const origFetch = globalThis.fetch
    globalThis.fetch = fetchMock
    try {
      await lab.loadCryptoMarket({ symbol: 'PEPEUSDT', interval: '15m' })
    } finally {
      globalThis.fetch = origFetch
    }

    expect(lab.effectiveInput.perpTwap).toBeGreaterThan(0)
    expect(lab.effectiveInput.spotTwap).toBeGreaterThan(0)
    expect(lab.effectiveInput.fundingRate).toBe(0.00015)
    expect(lab.effectiveInput.perpMarkPrice).toBeCloseTo(0.0000121, 10)
    expect(lab.market.markPrice).toBeCloseTo(lab.rows.at(-1).close, 12)
    expect(lab.input.entryPrice).toBeGreaterThan(0)
    expect(Array.isArray(lab.intradayMicrostructure)).toBe(true)
    expect(lab.intradayMicrostructure.at(-1).sessionId).toBeTruthy()
    expect(lab.activeUtcSession.badgeLabel).toBeTruthy()
    expect(lab.intradayChartOverlays.provenance.dataMode).toBe('live')

    lab.setInputField('perpTwap', 0.000013)
    expect(lab.effectiveInput.perpTwap).toBe(0.000013)
    lab.setActiveLeftTab('research')
    expect(lab.activeLeftTab).toBe('research')
  })

  it('scopes chartStrategyId across intraday crypto and daily equity switches and isolates perp overrides (T1.3, T1.4, T4.3)', async () => {
    const lab = useLabStore()
    const t0 = Date.UTC(2026, 9, 23, 0, 0)
    const intradayCsv = [
      'date,open,high,low,close,volume',
      ...Array.from({ length: 30 }, (_, i) => {
        const dt = new Date(t0 + i * 900_000).toISOString()
        const p = 60000 + Math.sin(i / 4) * 200
        return `${dt},${p},${p + 50},${p - 50},${p},100`
      }),
    ].join('\n')
    const dailyCsv = [
      'date,open,high,low,close,volume',
      ...Array.from({ length: 30 }, (_, i) => {
        const dt = new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10)
        const p = 1500 + i
        return `${dt},${p},${p + 10},${p - 10},${p},1000`
      }),
    ].join('\n')

    lab.importText(intradayCsv, 'BTC-15m')
    lab.source = { ...lab.source, id: 'crypto-BTCUSDT-15m', symbol: 'BTCUSDT', market: '加密', interval: '15m' }
    lab.setInputField('perpTwap', 95000)
    lab.setInputField('spotTwap', 88000)
    expect(lab.effectiveInput.perpTwap).toBe(95000)
    expect(lab.effectiveInput.spotTwap).toBe(88000)

    lab.setChartStrategy('intraday-pin-sniper')
    expect(lab.chartStrategyId).toBe('intraday-pin-sniper')
    expect(lab.chartStrategy.strategyId).toBe('intraday-pin-sniper')

    // Switch to CN daily equity via selectSample -> clears intraday-pin-sniper to off and strips perp overrides
    const moutai = lab.marketSamples.find((s) => s.symbol === '600519')
    await lab.selectSample(moutai)
    expect(lab.activeInterval).toBe('1d')
    expect(lab.effectiveTdpy).toBe(242)
    expect(lab.chartStrategyId).toBe('off')
    expect(lab.chartStrategy.strategyId).toBe('off')
    expect(lab.chartStrategy.active).toBe(false)
    expect(lab.effectiveInput.perpTwap).toBe(0)
    expect(lab.effectiveInput.spotTwap).toBe(0)
    expect(lab.effectiveInput.fundingRate).toBeNull()
    expect(lab.effectiveInput.perpMarkPrice).toBeNull()

    // Daily lp-carry-hybrid <-> intraday-lp-hybrid bidirectional mapping
    lab.setChartStrategy('lp-carry-hybrid')
    expect(lab.chartStrategyId).toBe('lp-carry-hybrid')

    lab.importText(intradayCsv, 'BTC-15m-again')
    lab.source = { ...lab.source, id: 'crypto-BTCUSDT-15m', symbol: 'BTCUSDT', market: '加密', interval: '15m' }
    expect(lab.chartStrategyId).toBe('intraday-lp-hybrid')
    expect(lab.chartStrategy.strategyId).toBe('intraday-lp-hybrid')

    // Switching back to daily maps intraday-lp-hybrid -> lp-carry-hybrid
    lab.importText(dailyCsv, 'AAPL-1d')
    lab.source = { ...lab.source, id: 'us-AAPL', symbol: 'AAPL', market: '美股', interval: '1d' }
    expect(lab.chartStrategyId).toBe('lp-carry-hybrid')
    expect(lab.chartStrategy.strategyId).toBe('lp-carry-hybrid')
  })

  it('keeps intradayHudTelemetry.side null when chartStrategyId is off', () => {
    const lab = useLabStore()
    const t0 = Date.UTC(2026, 9, 23, 0, 0)
    const intradayCsv = [
      'date,open,high,low,close,volume',
      ...Array.from({ length: 30 }, (_, i) => {
        const dt = new Date(t0 + i * 900_000).toISOString()
        const p = 60000 + Math.sin(i / 4) * 200
        return `${dt},${p},${p + 50},${p - 50},${p},100`
      }),
    ].join('\n')

    lab.importText(intradayCsv, 'BTC-15m-off')
    lab.source = { ...lab.source, id: 'crypto-BTCUSDT-15m', symbol: 'BTCUSDT', market: '加密', interval: '15m' }

    expect(lab.chartStrategyId).toBe('off')
    expect(lab.chartStrategy.active).toBe(false)
    expect(lab.intradayHudTelemetry.side).toBeNull()
  })

  it('aligns formulaPrds snapshot with live market, graph, orthogonalMr, ledger & formulaPath and switches perspectives', () => {
    const lab = useLabStore()
    const t0 = Date.UTC(2026, 9, 23, 0, 0)
    const csv = [
      'date,open,high,low,close,volume',
      ...Array.from({ length: 86 }, (_, i) => {
        const dt = new Date(t0 + i * 900_000).toISOString()
        const p = 60000 * (1 - 0.035 * Math.pow(0.78, i % 20))
        return `${dt},${p},${p * 1.004},${p * 0.996},${p},150`
      }),
    ].join('\n')

    lab.importText(csv, 'BTC-15m-prd')
    lab.source = { ...lab.source, id: 'crypto-BTCUSDT-15m', symbol: 'BTCUSDT', market: '加密', interval: '15m' }
    lab.setCursorIndex(lab.rows.length - 1)
    lab.setChartStrategy('intraday-lp-hybrid')

    const prds = lab.formulaPrds
    expect(Array.isArray(prds)).toBe(true)
    const expBands = prds.find((p) => p.id === 'exponential-delta-bands')
    const orthMr = prds.find((p) => p.id === 'orthogonal-mean-reversion')
    const bleed = prds.find((p) => p.id === 'exact-convexity-bleed')
    const ledger = prds.find((p) => p.id === 'dual-physical-ledger')
    expect(expBands?.scenarios?.currentStatus).not.toBe('missing-input')
    expect(expBands?.activePerspective?.exposure).not.toContain('--')
    expect(orthMr?.scenarios?.currentStatus).not.toBe('missing-input')
    expect(bleed?.scenarios?.currentStatus).not.toBe('missing-input')
    expect(ledger?.scenarios?.currentStatus).not.toBe('missing-input')

    const altPerspId = expBands.perspectives[1].id
    lab.setFormulaPerspective('exponential-delta-bands', altPerspId)
    const updated = lab.formulaPrds.find((p) => p.id === 'exponential-delta-bands')
    expect(updated.activePerspectiveId).toBe(altPerspId)
    expect(updated.activePerspective.surfacePolarity).toBe(expBands.perspectives[1].surfacePolarity)
  })
})
