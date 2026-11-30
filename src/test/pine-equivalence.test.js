import { describe, expect, it } from 'vitest'
import { loadCsv } from './helpers/loadCsv.js'
import { DEFAULTS as PINE_DEFAULTS, derivePineWindows, pineEquivalent } from '../../scripts/verify-pine-equivalence.mjs'
import { buildMarketState } from '../domain/market-data/cost.js'
import { buildFormulaPath } from '../domain/formula-research/path/formulaPath.js'
import { deviationScore } from '../domain/formulas/core.js'
import { inferTdpy } from '../domain/market-data/tdpy.js'

const FIXTURES = [
  { symbol: 'GOOG', path: 'public/data/GOOG-1d.csv' },
  { symbol: 'AAPL', path: 'public/data/AAPL-1d.csv' },
  { symbol: '600519', path: 'public/data/600519-1d.csv' },
  { symbol: 'BTCUSDT', path: 'public/data/BTCUSDT-1d.csv' },
]

const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-9)

function latestEligiblePrefix(rows, tradingDaysPerYear, { marketMode, deltaMode, halfLifeBars = 16 } = {}) {
  const path = buildFormulaPath(rows, {
    tradingDaysPerYear,
    costHalfLifeBars: halfLifeBars,
    deltaSlope: PINE_DEFAULTS.delta_slope,
    marketMode,
    deltaMode,
  })
  for (let index = path.length - 1; index >= 0; index -= 1) {
    if (path[index].formulaHorizonSessions) return { rows: rows.slice(0, index + 1), point: path[index] }
  }
  throw new Error('fixture 没有可验证的动态恢复周期')
}

for (const { symbol, path } of FIXTURES) {
  describe(`Pine v2.1 Exact ↔ JS domain alignment: ${symbol}`, () => {
    const rows = loadCsv(path)
    const tdpy = inferTdpy({ symbol }).value
    const jsV2 = buildMarketState(rows, { tradingDaysPerYear: tdpy, barsPerYear: tdpy, halfLifeBars: 16 })
    const pineV2 = pineEquivalent(rows, { engine_mode: 'v2.1 Exact', trading_sessions_per_year: tdpy })

    it('默认启用 v2.1 Exact（EWMA N_eff + Yang-Zhang k*_w + 指数律 GetDelta）并逐字段对齐', () => {
      expect(PINE_DEFAULTS.engine_mode).toBe('v2.1 Exact')
      expect(rel(pineV2.cost_anchor, jsV2.costAnchor)).toBeLessThan(1e-10)
      expect(rel(pineV2.n_eff, jsV2.nEff)).toBeLessThan(1e-10)
      expect(rel(pineV2.cost_low, jsV2.costLow)).toBeLessThan(1e-9)
      expect(rel(pineV2.cost_high, jsV2.costHigh)).toBeLessThan(1e-9)
      expect(rel(pineV2.annual_vol, jsV2.yangZhangAnnualVol)).toBeLessThan(1e-9)
      expect(rel(pineV2.atr_pct, jsV2.atrPercent)).toBeLessThan(1e-10)
    })

    it('v2.1 最近可用前缀对齐 Stambaugh-Kendall κ_{P,adj}、HL_P、指数律多空双侧 GetDelta', () => {
      const eligible = latestEligiblePrefix(rows, tdpy, {
        marketMode: 'turnover-ewma-invariant',
        deltaMode: 'exponential',
      })
      const twin = pineEquivalent(eligible.rows, { engine_mode: 'v2.1 Exact', trading_sessions_per_year: tdpy })
      const point = eligible.point
      const context = point.fieldStates.formulaHorizonSessions.context

      expect(twin.kappa_p_adj).toBeGreaterThan(0)
      expect(rel(twin.kappa_p_adj, context.meanReversion.kappaPAdj)).toBeLessThan(1e-9)
      expect(rel(twin.half_life_sessions, context.meanReversion.halfLifeSessions)).toBeLessThan(1e-9)
      expect(twin.formula_horizon_sessions).toBe(point.formulaHorizonSessions)
      expect(rel(twin.long_low, point.deltaLower)).toBeLessThan(1e-9)
      expect(rel(twin.long_high, point.deltaUpper)).toBeLessThan(1e-9)
      expect(rel(twin.short_low, point.deltaShortLower)).toBeLessThan(1e-9)
      expect(rel(twin.short_high, point.deltaShortUpper)).toBeLessThan(1e-9)
    })

    it('支持用户调节半衰期 h (cost_half_life) 与斜率 d (delta_slope) 并与 JS 域计算联动一致', () => {
      const customH = 32
      const customD = 0.45
      const jsCustom = buildMarketState(rows, { tradingDaysPerYear: tdpy, barsPerYear: tdpy, halfLifeBars: customH })
      const pineCustom = pineEquivalent(rows, {
        engine_mode: 'v2.1 Exact',
        trading_sessions_per_year: tdpy,
        cost_half_life: customH,
        yz_half_life: customH,
        delta_slope: customD,
      })
      expect(pineCustom.cost_anchor).not.toBeCloseTo(pineV2.cost_anchor, 3)
      expect(rel(pineCustom.cost_anchor, jsCustom.costAnchor)).toBeLessThan(1e-10)
      expect(rel(pineCustom.annual_vol, jsCustom.yangZhangAnnualVol)).toBeLessThan(1e-9)
    })
  })

  describe(`Pine v1 Legacy Parity ↔ JS prefix-causal alignment: ${symbol}`, () => {
    const rows = loadCsv(path)
    const tdpy = inferTdpy({ symbol }).value
    const jsRef = buildMarketState(rows, { tradingDaysPerYear: tdpy, mode: 'adaptive-prefix' })
    const pine = pineEquivalent(rows, { engine_mode: 'v1 Legacy Parity', trading_sessions_per_year: tdpy })

    it('使用网站推导的交易日年化口径', () => {
      expect(tdpy).toBe(symbol === 'BTCUSDT' ? 365 : symbol === '600519' ? 242 : 252)
    })

    it('Legacy 窗口由当前前缀推导，不含 30/60 默认周期', () => {
      const windows = derivePineWindows(rows.length)
      expect(pine.prefix_n).toBe(rows.length)
      expect(pine.cost_window).toBe(windows.cost_window)
      expect(pine.recent_window).toBe(windows.recent_window)
      expect(pine.vol_window).toBe(windows.cost_window)
      expect(jsRef.windowSpec).toMatchObject({
        cost: windows.cost_window,
        recent: windows.recent_window,
        vol: windows.cost_window,
        mode: 'adaptive-prefix',
      })
    })

    it('Legacy 成本锚、成本带、年化波动率与 recent ATR 对齐', () => {
      expect(rel(pine.cost_anchor, jsRef.costAnchor)).toBeLessThan(1e-10)
      expect(rel(pine.cost_low, jsRef.costLow)).toBeLessThan(1e-10)
      expect(rel(pine.cost_high, jsRef.costHigh)).toBeLessThan(1e-10)
      expect(rel(pine.annual_vol, jsRef.annualVol)).toBeLessThan(1e-10)
      expect(rel(pine.atr_pct, jsRef.atrPercent)).toBeLessThan(1e-10)
    })

    it('当 0<q<1 不成立时不输出周期、GetDelta、z 或信号', () => {
      if (pine.recovery_fraction > 0 && pine.recovery_fraction < 1 && pine.rho > 0 && pine.rho < 1) return
      expect(pine.formula_ready).toBe(false)
      expect(pine.signals_enabled).toBe(false)
      expect(Number.isNaN(pine.formula_horizon_sessions)).toBe(true)
      expect(Number.isNaN(pine.long_low)).toBe(true)
      expect(Number.isNaN(pine.z_score)).toBe(true)
    })

    it('在最近可用前缀对齐 expanding rho、q、H、GetDelta 和 z', () => {
      const eligible = latestEligiblePrefix(rows, tdpy, {
        marketMode: 'adaptive-prefix',
        deltaMode: 'pade-legacy',
      })
      const twin = pineEquivalent(eligible.rows, {
        engine_mode: 'v1 Legacy Parity',
        trading_sessions_per_year: tdpy,
      })
      const point = eligible.point
      const context = point.fieldStates.formulaHorizonSessions.context

      expect(twin.rho).toBeGreaterThan(0)
      expect(twin.rho).toBeLessThan(1)
      expect(rel(twin.rho, context.meanReversion.arCoefficient)).toBeLessThan(1e-10)
      expect(rel(twin.half_life_sessions, context.meanReversion.halfLifeSessions)).toBeLessThan(1e-10)
      expect(twin.side).toBe(context.side)
      expect(twin.target_source).toBe(context.targetSource)
      expect(rel(twin.target_price, context.targetPrice)).toBeLessThan(1e-10)
      expect(twin.cycle_start_source).toBe(context.cycleStartSource)
      expect(twin.cycle_start_date).toBe(context.cycleStartDate)
      expect(twin.cycle_start_index).toBe(context.cycleStartIndex)
      expect(twin.cycle_start_lookback_sessions).toBe(context.cycleStartLookbackSessions)
      expect(rel(twin.cycle_start_price, context.cycleStartPrice)).toBeLessThan(1e-10)
      expect(rel(twin.anchor_gap, context.anchorGap)).toBeLessThan(1e-10)
      expect(rel(twin.target_gap, context.targetGap)).toBeLessThan(1e-10)
      expect(rel(twin.recovery_fraction, point.recoveryFraction)).toBeLessThan(1e-10)
      expect(twin.formula_horizon_sessions).toBe(point.formulaHorizonSessions)
      expect(rel(twin.long_cost, point.deltaCost)).toBeLessThan(1e-10)
      expect(rel(twin.long_low, point.deltaLower)).toBeLessThan(1e-10)
      expect(rel(twin.long_high, point.deltaUpper)).toBeLessThan(1e-10)

      const dev = deviationScore({
        costDistance: twin.cost_distance,
        annualVol: twin.annual_vol,
        formulaHorizonSessions: twin.formula_horizon_sessions,
        tradingDaysPerYear: tdpy,
      })
      expect(rel(twin.z_score, dev.z)).toBeLessThan(1e-10)
      expect(rel(twin.match_pct, dev.deviationPercentile)).toBeLessThan(1e-10)
      expect(twin.signals_enabled).toBe(true)
    })

    it('LP 显示区间仍以同一成本锚为参考', () => {
      const lower = jsRef.costAnchor * Math.max(1 - PINE_DEFAULTS.lp_range_width, 0.001)
      const upper = jsRef.costAnchor * (1 + PINE_DEFAULTS.lp_range_width * PINE_DEFAULTS.lp_skew)
      expect(rel(pine.lp_lower, lower)).toBeLessThan(1e-10)
      expect(rel(pine.lp_upper, upper)).toBeLessThan(1e-10)
    })
  })
}

describe('Pine ↔ JS 动态周期结构分支', () => {
  const rows = loadCsv('public/data/GOOG-1d.csv')
  const tdpy = inferTdpy({ symbol: 'GOOG' }).value
  const path = buildFormulaPath(rows, {
    tradingDaysPerYear: tdpy,
    deltaSlope: PINE_DEFAULTS.delta_slope,
    marketMode: 'adaptive-prefix',
    deltaMode: 'pade-legacy',
  })
  const cases = [
    { side: 'long', source: 'adaptive-cost-window-low-extreme' },
    { side: 'short', source: 'adaptive-cost-window-high-extreme' },
    { side: 'long', source: 'recent-dynamic-lower-crossing' },
    { side: 'short', source: 'recent-dynamic-upper-crossing' },
  ]

  for (const scenario of cases) {
    it(`${scenario.side} / ${scenario.source} 与 JS 前缀算法逐字段一致`, () => {
      const index = findEligibleIndex(path, scenario)
      expect(index).toBeGreaterThanOrEqual(0)
      const point = path[index]
      const context = point.fieldStates.formulaHorizonSessions.context
      const twin = pineEquivalent(rows.slice(0, index + 1), {
        engine_mode: 'v1 Legacy Parity',
        trading_sessions_per_year: tdpy,
      })

      expect(twin.side).toBe(context.side)
      expect(twin.target_source).toBe(context.targetSource)
      expect(rel(twin.target_price, context.targetPrice)).toBeLessThan(1e-10)
      expect(twin.cycle_start_source).toBe(context.cycleStartSource)
      expect(twin.cycle_start_date).toBe(context.cycleStartDate)
      expect(twin.cycle_start_index).toBe(context.cycleStartIndex)
      expect(twin.cycle_start_lookback_sessions).toBe(context.cycleStartLookbackSessions)
      expect(rel(twin.cycle_start_price, context.cycleStartPrice)).toBeLessThan(1e-10)
      expect(rel(twin.recovery_fraction, context.recoveryFraction)).toBeLessThan(1e-10)
      expect(twin.formula_horizon_sessions).toBe(context.modelHorizonSessions)
    })
  }
})

describe('参数配置能力与固定持有期防污染', () => {
  it('暴露可调半衰期 h、斜率 d 与多空显示侧，同时禁止固定 holding_days 覆盖前缀恢复周期', () => {
    expect(PINE_DEFAULTS).toHaveProperty('cost_half_life', 16)
    expect(PINE_DEFAULTS).toHaveProperty('yz_half_life', 16)
    expect(PINE_DEFAULTS).toHaveProperty('delta_slope', 0.3)
    expect(PINE_DEFAULTS).toHaveProperty('delta_band_mode', 'Auto')
    expect(PINE_DEFAULTS).not.toHaveProperty('holding_days')
    expect(PINE_DEFAULTS).not.toHaveProperty('formula_horizon_sessions')
  })

  it('旧 holding_days 输入不能悄悄改写恢复周期 H', () => {
    const rows = loadCsv('public/data/AAPL-1d.csv')
    const a = pineEquivalent(rows, { trading_sessions_per_year: 252 })
    const b = pineEquivalent(rows, {
      trading_sessions_per_year: 252,
      holding_days: 30,
      formula_horizon_days: 30,
      formula_horizon_sessions: 30,
    })
    expect(b).toEqual(a)
  })
})

function findEligibleIndex(path, { side, source }) {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const context = path[index]?.fieldStates?.formulaHorizonSessions?.context
    if (context?.eligible && context.side === side && context.cycleStartSource === source) return index
  }
  return -1
}
