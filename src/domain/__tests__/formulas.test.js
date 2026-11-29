import { describe, expect, it } from 'vitest'
import { deviationScore, deriveDrawdownFeatures, deriveDynamicHoldingState, normalCdf } from '../formulas/core.js'

describe('normalCdf', () => {
  it('返回 0~1 区间', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 3)
    expect(normalCdf(2)).toBeGreaterThan(0.97)
    expect(normalCdf(-2)).toBeLessThan(0.03)
  })
  it('处理无穷', () => {
    expect(normalCdf(Infinity)).toBe(1)
    expect(normalCdf(-Infinity)).toBe(0)
  })
})

describe('deviationScore probability semantics', () => {
  it('只输出正态参考极端度与双尾质量，不伪造均值回归概率', () => {
    const score = deviationScore({
      costDistance: -0.04,
      annualVol: 0.3,
      formulaHorizonSessions: 20,
      tradingDaysPerYear: 252,
    })
    expect(score.deviationPercentile).toBeGreaterThan(0)
    expect(score.twoSidedTailProbability).toBeCloseTo(1 - score.deviationPercentile, 10)
    expect(score.probabilitySemantics).toContain('not-mean-reversion-probability')
    expect(score).not.toHaveProperty('regressionProb')
  })

  it('缺少交易会话年基或只给旧 holdingDays 时拒绝计算', () => {
    expect(deviationScore({ costDistance: -0.04, annualVol: 0.3, formulaHorizonSessions: 20 })).toBeNull()
    expect(deviationScore({ costDistance: -0.04, annualVol: 0.3, holdingDays: 20, tradingDaysPerYear: 252 })).toBeNull()
  })
})

describe('deriveDynamicHoldingState', () => {
  const repairDrawdown = {
    status: 'ok',
    drawdownDepth: -0.22,
    drawdownSpeedFast: 0.002,
    drawdownSpeedSlow: 0.04,
    drawdownRepair: 0.22,
    drawdownAge: { peakSessions: 58, troughSessions: 6 },
  }

  it('回撤继续扩张时，即使 z/LP 很强也输出等待', () => {
    const state = deriveDynamicHoldingState({
      zScore: -3.2,
      halfLifeSessions: 6,
      entryPrice: 90,
      anchorPrice: 100,
      targetPrices: { costLower: 94, anchor: 100, lpUpper: 103 },
      lpPercentile: 1,
      drawdown: { ...repairDrawdown, drawdownSpeedFast: -0.03, drawdownSpeedSlow: -0.08 },
    })

    expect(state.status).toBe('等待')
    expect(state.phase).toBe('falling-expansion')
    expect(state.holdingPlan.shortTrade.blockedReasons).toContain('drawdown-expanding')
  })

  it('修复启动时允许 costLower 和 nearAnchor 进入候选里程碑', () => {
    const state = deriveDynamicHoldingState({
      zScore: -2.8,
      halfLifeSessions: 6,
      entryPrice: 90,
      anchorPrice: 100,
      targetPrices: { costLower: 94, anchor: 100, lpUpper: 103 },
      costSlopePct: 0,
      drawdown: repairDrawdown,
    })

    expect(state.status).toBe('观察')
    expect(state.phase).toBe('repair-start')
    expect(state.milestones.map((item) => item.id)).toEqual(['firstRepair', 'baseAnchor', 'stretch'])
    expect(state.holdingPlan.shortTrade.targetId).toBe('firstRepair')
    expect(state.expectation.profileExpectations.shortTrade.targetId).toBe('firstRepair')
    expect(state.expectation.profileExpectations.shortTrade.expectedSessions).toBeCloseTo(
      state.holdingPlan.shortTrade.expectedSessions,
      2,
    )
    expect(state.expectation.profileExpectations.fundCycle.targetId).toBe('firstRepair')
    expect(state.milestones[0].returnPerSessionPct).toBeGreaterThan(0)
    expect(state.expectation.profileExpectations.fundCycle).not.toHaveProperty('monthlyEfficiencyPct')
    expect(state.state).not.toHaveProperty('halfLifeDays')
  })

  it('固定周期旧字段不进入规范化契约，两个计划只消费目标推导周期', () => {
    const state = deriveDynamicHoldingState({
      zScore: -3.1,
      halfLifeSessions: 20,
      entryPrice: 90,
      anchorPrice: 100,
      targetPrices: { costLower: 94, anchor: 100, lpUpper: 104 },
      drawdown: repairDrawdown,
      profiles: {
        shortTrade: { minDays: 2, maxDays: 10, minimumGrossReturn: 0.03 },
        fundCycle: { minDays: 20, maxDays: 120, minimumGrossReturn: 0.03 },
      },
    })

    expect(state.holdingPlan.shortTrade.status).toBe('观察')
    expect(state.holdingPlan.shortTrade.blockedReasons).not.toContain('holding-window')
    expect(state.holdingPlan.fundCycle.status).toBe('观察')
    expect(state.holdingPlan.fundCycle.action).toBe('review')
    expect(state.holdingPlan.fundCycle.targetId).toBe('firstRepair')
    expect(state.profiles.shortTrade).not.toHaveProperty('minDays')
    expect(state.profiles.shortTrade).not.toHaveProperty('maxDays')
    expect(state.profiles.fundCycle).not.toHaveProperty('minDays')
    expect(state.profiles.fundCycle).not.toHaveProperty('maxDays')
  })

  it('lpUpper 超过锚点时标记为 post-anchor-extension 且不作为默认短线退出', () => {
    const state = deriveDynamicHoldingState({
      zScore: -3,
      halfLifeSessions: 5,
      entryPrice: 90,
      anchorPrice: 100,
      targetPrices: { costLower: 94, anchor: 100, lpUpper: 104 },
      drawdown: repairDrawdown,
    })

    const stretch = state.milestones.find((item) => item.id === 'stretch')
    expect(stretch.blockedReasons).toContain('post-anchor-extension')
    expect(state.holdingPlan.shortTrade.targetId).not.toBe('stretch')
  })

  it('数据不足时输出需刷新数据和 insufficient-history', () => {
    const rows = Array.from({ length: 2 }, (_, index) => ({ close: 100 - index }))
    const drawdown = deriveDrawdownFeatures({ rows })
    const state = deriveDynamicHoldingState({
      zScore: -2,
      halfLifeSessions: 5,
      entryPrice: 90,
      anchorPrice: 100,
      targetPrices: { costLower: 94, anchor: 100 },
      drawdown,
    })

    expect(drawdown.status).toBe('insufficient-history')
    expect(state.status).toBe('需刷新数据')
    expect(state.phase).toBe('insufficient-history')
  })

  it('回撤速度窗口由可见前缀推导，追加未来数据不改写旧时点', () => {
    const prefix = Array.from({ length: 40 }, (_, index) => ({ close: 120 - index * 0.4 + Math.sin(index) }))
    const future = Array.from({ length: 20 }, (_, index) => ({ close: 90 + index * 3 }))
    const before = deriveDrawdownFeatures({ rows: prefix })
    const after = deriveDrawdownFeatures({ rows: [...prefix, ...future], index: prefix.length - 1 })

    expect(after).toEqual(before)
    expect(before.windowSpec.mode).toBe('expanding-prefix')
    expect(before.windowSpec.fastLagSessions).toBeLessThan(before.windowSpec.slowLagSessions)
    expect(before).not.toHaveProperty('lookbackDays')
    expect(before.drawdownAge).not.toHaveProperty('peakDays')
  })
})
