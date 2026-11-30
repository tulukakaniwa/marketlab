import { makePerspective, STRATEGY_PRD_ENTRIES } from './formulaPrdStrategySpecs.js'

export const FORMULA_PRD_IDS = Object.freeze([
  'invariant-market-state',
  'exponential-delta-bands',
  'exact-convexity-bleed',
  'orthogonal-mean-reversion',
  'ou-barrier-passage',
  'conditional-ladder-weights',
  'dual-physical-ledger',
  'tail-aware-woodbury',
])

const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)
const fin = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null)

function extractSnapshotMetrics(s = {}) {
  const m = s?.market ?? {}
  const g = s?.graph ?? {}
  const b = s?.baseline ?? {}
  const af = s?.activeFrame ?? {}
  const surf = s?.surface3d ?? {}
  const fpLast = Array.isArray(s?.formulaPath) ? s.formulaPath.at(-1) : null
  const mrCtx = fpLast?.fieldStates?.formulaHorizonSessions?.context?.meanReversion ?? null
  const mr = s?.orthogonalMr ?? g?.stateRecurrence ?? mrCtx ?? {}

  const markPrice =
    pos(s.markPrice) ?? pos(m.markPrice) ?? pos(b.markPrice) ?? pos(af.markPrice) ?? pos(g?.inputs?.entryPrice)
  const costAnchor =
    pos(s.costAnchor) ?? pos(m.costAnchor) ?? pos(b.anchorPrice) ?? pos(af.anchorPrice) ?? pos(g?.inputs?.costAnchor)
  const annualVol =
    pos(s.yangZhangAnnualVol) ?? pos(m.yangZhangAnnualVol) ?? pos(m.annualVol) ?? pos(b.annualVol) ?? pos(g?.inputs?.iv)
  const barsPerYear =
    pos(s.barsPerYear) ?? pos(m.barsPerYear) ?? pos(g?.inputs?.barsPerYear) ?? pos(g?.inputs?.tradingDaysPerYear) ?? 365
  const nEff = pos(s.nEff) ?? pos(m.nEff) ?? pos(m?.windowSpec?.nEff)
  const deltaLow =
    pos(s.deltaLow) ?? pos(b.bandLower) ?? pos(surf?.deltaBand?.long?.low) ?? pos(g?.deltaBands?.long?.low)
  const deltaHigh =
    pos(s.deltaHigh) ?? pos(b.bandUpper) ?? pos(surf?.deltaBand?.long?.high) ?? pos(g?.deltaBands?.long?.high)
  const omega = fin(s.omega) ?? fin(surf?.deltaBand?.omega) ?? fin(g?.deltaBands?.omega)
  const bleedPerBar =
    fin(s.bleedPerBar) ??
    fin(b.bleedRatePerBar) ??
    fin(af.effectiveBleedRatePerBar) ??
    fin(af.bleedRatePerBar) ??
    fin(surf?.curvatureAtMark?.effectiveBleedRatePerBar) ??
    fin(surf?.curvatureAtMark?.bleedRatePerBar) ??
    fin(fpLast?.deltaExactBleedRate) ??
    fin(b.bleedPerBar) ??
    fin(af.bleedPerBar) ??
    fin(fpLast?.deltaCurvatureBleedPerBar)
  const netCarryPerBar =
    fin(s.netCarryPerBar) ?? fin(af.netCarryPerBar) ?? fin(s.ledger?.netCarryPerBar) ?? fin(fpLast?.netCarry)
  const feeCarryPerBar =
    fin(s.feeCarryPerBar) ?? fin(s.ledger?.spreadCapture) ?? fin(s.ledger?.poolFeeCarry) ?? fin(af.feeCarryPerBar)
  const fundingRate = fin(s.fundingRate) ?? fin(s.effectiveInput?.fundingRate) ?? fin(s.ledger?.fundingCashflow)
  const kappaP = fin(s.kappaP) ?? fin(mr.kappaPAdj) ?? fin(mr.kappaP)
  const muA = fin(s.muA) ?? fin(mr.muA)
  const halfLifeBars = pos(s.halfLifeBars) ?? pos(b.halfLifeBars) ?? pos(mr.halfLifeBars) ?? pos(mr.halfLifeSessions)
  const anchorCollapseDetected = Boolean(s.anchorCollapseDetected ?? mr.anchorCollapseDetected)
  const ou = s.ouPassage ?? g?.orderLadderDiagnostics?.markBarrierPassage ?? {}
  const uTargetProb = fin(s.uTargetProb) ?? fin(ou.uTargetProb) ?? fin(ou.targetBeforeStopProb)
  const expectedBars = fin(s.expectedBars) ?? fin(ou.expectedBars)
  const rungs =
    s.ladderRungs ??
    af?.ladder?.rungs ??
    surf?.sqrtLinearization?.rungs ??
    g?.plan?.primaryOrders ??
    s.chartStrategy?.latestSignal?.rungs ??
    []
  const wb = s.woodburyDiagnostics ?? s.woodbury ?? {}
  const crashFrameCount = fin(s.crashFrameCount) ?? fin(wb.crashFrameCount)
  const tailBetaMap = s.tailBetaMap ?? wb.tailBetaMap ?? null
  const tailFactorShare =
    fin(s.tailFactorVarianceShare) ?? fin(wb.tailFactorVarianceShare) ?? fin(wb.factorVarianceShare)
  return {
    markPrice,
    costAnchor,
    annualVol,
    barsPerYear,
    nEff,
    deltaLow,
    deltaHigh,
    omega,
    bleedPerBar,
    netCarryPerBar,
    feeCarryPerBar,
    fundingRate,
    kappaP,
    muA,
    halfLifeBars,
    anchorCollapseDetected,
    uTargetProb,
    expectedBars,
    rungs,
    wb,
    crashFrameCount,
    tailBetaMap,
    tailFactorShare,
    ledgerMode: s.ledgerMode ?? s.ledger?.ledgerMode ?? 'cex-perp-mm',
    sigmaBar: annualVol && barsPerYear ? annualVol / Math.sqrt(barsPerYear) : null,
    costDist: markPrice && costAnchor ? (markPrice - costAnchor) / costAnchor : null,
  }
}

const PRD_CATALOG = {
  'invariant-market-state': {
    id: 'invariant-market-state',
    title: '指数衰减市场成本与 Yang-Zhang 波动率',
    background:
      '固定窗口均线或全量累计 VWAP 会随拉取 K 线起点变化而漂移；仅看收盘价算波动则会漏掉长上下影扫损与隔夜跳空。',
    designIntent:
      '用成交量加权指数衰减记忆配合 Kish 有效样本量 N_eff 在线递推成本锚，并以最小方差权重融合跳空与盘中极差得到 σ_YZ。',
    reflection:
      '链下与加密盘面存在刷量对倒与结算脉冲，成交量放大未必代表真实换手；极端封板或流动性抽干闪崩时，历史极差仍会滞后于真实尾部风险。',
    scenarios: {
      whenToUse: '多周期 K 线成本锚递推、有效样本量 N_eff 统计及高低极差波动率估计。',
      whenForbidden: '成交量长期缺失或行情停牌时退化为等权近端均值，不宜直接用于高杠杆仓位计算。',
    },
    counterparties: {
      subject: '成本与波动状态估计模块',
      object: '盘中极差与跨期跳空风险',
      valueTransfer: '将影线与隔夜跳空纳入 σ_YZ，减小仅按收盘价估计波动时的低估偏差。',
    },
    eval(x) {
      const ready = x.costAnchor !== null && x.annualVol !== null && x.nEff !== null
      const status = !ready ? 'missing-input' : x.annualVol > 1.2 ? 'warning' : 'active'
      const edge = x.costDist !== null ? -x.costDist : null
      return {
        currentStatus: status,
        perspectives: [
          makePerspective(
            'mean-reverter',
            '均值回归视角',
            'long-pin',
            1,
            edge,
            `N_eff=${x.nEff?.toFixed(1) ?? '--'} · σ_YZ=${x.annualVol ? (x.annualVol * 100).toFixed(1) + '%' : '--'}`,
            x.costDist !== null && x.costDist < 0
              ? '价格低于成本锚，观察止跌与回归条件'
              : '价格高于成本锚，观察溢价回落风险',
            1,
          ),
          makePerspective(
            'range-risk-auditor',
            '极差风控视角',
            'risk-neutral',
            0,
            x.sigmaBar !== null ? -x.sigmaBar : null,
            `σ_bar=${x.sigmaBar ? (x.sigmaBar * 100).toFixed(2) + '%' : '--'}`,
            '以单根 K 线极差波动约束单笔风险敞口',
            0,
          ),
          makePerspective(
            'momentum-chaser',
            '顺势跟踪视角',
            'long-gamma',
            -1,
            x.costDist,
            `偏离=${x.costDist !== null ? (x.costDist * 100).toFixed(2) + '%' : '--'}`,
            '放量偏离且成本锚同向移动时，顺势优先于逆势接单',
            -1,
          ),
        ],
      }
    },
  },
  'exponential-delta-bands': {
    id: 'exponential-delta-bands',
    title: '指数GetDelta 价格带与逆映射',
    background:
      '旧有理分式 (1+ω)²/(1-ω)² 在高波动或长周期（ω ≥ 1）下分母发散，且实盘常需由人工拖定的上下轨反推隐含波动率。',
    designIntent:
      '由分段 C¹ 备兑价值函数导出 r_T = e^{4ω}z 与闭式对数逆映射，保证高波区严格正定可逆，并在计价物倒数下满足 Möbius 对合。',
    reflection:
      '指数价格带只是风险几何划分而非方向预测信号；若波动率估计失真或盘口深度断层，平滑的价格带并不能阻止单边行情直接击穿。',
    scenarios: {
      whenToUse: '计算目标斜率对应的价格走廊 [P_low, P_high]、由区间宽度反算隐含波动率及多空对偶带。',
      whenForbidden: '参数 z < 1 时定义域不成立；单边流动性不足时不宜做窄区间双边报价。',
    },
    counterparties: {
      subject: '区间报价 / 被动提供流动性方',
      object: '突破买方 (波动率多头)',
      valueTransfer: '被动方在 [C/r_T, C·r_T] 内提供深度获取价差，突破方支付价差换取越界凸性收益。',
    },
    eval(x) {
      const ready = x.deltaLow !== null && x.deltaHigh !== null && x.markPrice !== null
      const width = ready ? (x.deltaHigh - x.deltaLow) / x.markPrice : null
      const status = !ready ? 'missing-input' : x.omega !== null && x.omega >= 1 ? 'warning' : 'active'
      return {
        currentStatus: status,
        perspectives: [
          makePerspective(
            'long-band-maker',
            '多头价格带视角',
            'short-gamma',
            1,
            width !== null ? width * 0.25 : null,
            `r_T 带宽=${width !== null ? (width * 100).toFixed(2) + '%' : '--'}`,
            '在多头价格带内评估分批承接与止盈区间',
            1,
          ),
          makePerspective(
            'short-dual-mirror',
            '空头备兑对偶视角',
            'short-squeeze',
            -1,
            width !== null ? -width * 0.25 : null,
            `对称带 [${x.deltaLow?.toFixed(2) ?? '--'}, ${x.deltaHigh?.toFixed(2) ?? '--'}]`,
            '在同计价物下按 1-d 构造备兑空头价格带；计价物倒数对应 Möbius 映射',
            -1,
          ),
          makePerspective(
            'vol-arbitrageur',
            '隐含波动反算视角',
            'long-gamma',
            1,
            x.annualVol,
            `ω=${x.omega !== null ? x.omega.toFixed(3) : '--'}`,
            '由 ln(r/z)/(4√τ) 反算区间隐含波动率',
            0,
          ),
        ],
      }
    },
  },
  'exact-convexity-bleed': {
    id: 'exact-convexity-bleed',
    title: 'Bregman凸性损耗 与手续费死区积分',
    background:
      '被动做市与集中流动性常因小幅震荡频繁调仓亏光手续费，或在大跳空出界时用二阶泰勒近似严重低估真实库存亏损。',
    designIntent:
      '以价值函数的精确 Bregman 有限差分 ΔV_exact 替代局部泰勒近似，并用无相消高斯超越积分 Ψ(η) 扣除手续费死区内免调仓部分。',
    reflection:
      '事前死区衰减依赖单步小扩散近似正态的假设；真实盘面具有厚尾跳跃与毒流抢跑，一旦发生跨边界跳空，死区缓冲将完全失效。',
    scenarios: {
      whenToUse: '比较做市费率收入与凸性损耗，区分死区内小幅波动与跨边界跳跃损耗。',
      whenForbidden: '价格持续跳出区间时，死区衰减不再提供保护，需按完整有限差分计提亏损。',
    },
    counterparties: {
      subject: '被动做市方 (Short Gamma)',
      object: '套利与突破成交方 (Long Gamma)',
      valueTransfer: '被动方承担 -ΔV_exact 再平衡损耗，需由点差与手续费收入覆盖方可维持正期望。',
    },
    eval(x) {
      const ready = x.bleedPerBar !== null
      const carry = x.netCarryPerBar ?? x.feeCarryPerBar ?? 0
      const makerEdge = ready ? carry - x.bleedPerBar : null
      const takerEdge = ready ? x.bleedPerBar - Math.abs(carry) * 0.25 : null
      const status = !ready ? 'missing-input' : makerEdge < 0 ? 'warning' : 'active'
      return {
        currentStatus: status,
        perspectives: [
          makePerspective(
            'maker-short-gamma',
            '被动做市方 (Short Gamma)',
            'short-gamma',
            -1,
            makerEdge,
            `净利差=${makerEdge !== null ? (makerEdge * 1e4).toFixed(2) + 'bps' : '--'}`,
            makerEdge !== null && makerEdge > 0
              ? '费率与点差高于估计凸性损耗'
              : '跳跃损耗高于费率收入，宜缩减报价或对冲',
            1,
          ),
          makePerspective(
            'taker-long-gamma',
            '突破买方 (Long Gamma)',
            'long-gamma',
            1,
            takerEdge,
            `凸性项=${x.bleedPerBar !== null ? (x.bleedPerBar * 1e4).toFixed(2) + 'bps' : '--'}`,
            '单步波幅超过费率死区时，买方获得正凸性收益',
            -1,
          ),
          makePerspective(
            'risk-liquidator',
            '风控计提视角',
            'risk-neutral',
            0,
            x.bleedPerBar !== null ? -x.bleedPerBar : null,
            `Bregman ΔV>=0`,
            '按 ΔV_exact 非负有限差分计提跳空保证金缓冲',
            0,
          ),
        ],
      }
    },
  },
  ...STRATEGY_PRD_ENTRIES,
}

export const FORMULA_PRD_SPECS = Object.freeze(
  Object.fromEntries(
    FORMULA_PRD_IDS.map((id) => {
      const s = PRD_CATALOG[id]
      return [
        id,
        Object.freeze({
          id: s.id,
          title: s.title,
          background: s.background,
          designIntent: s.designIntent,
          reflection: s.reflection,
          scenarios: s.scenarios,
          counterparties: s.counterparties,
        }),
      ]
    }),
  ),
)

export function evaluateFormulaPrd(formulaId, snapshot = {}, perspectiveId = null) {
  const spec = PRD_CATALOG[formulaId]
  if (!spec) return null
  const metrics = extractSnapshotMetrics(snapshot ?? {})
  const { currentStatus, perspectives } = spec.eval(metrics)
  const activePerspective = (perspectiveId ? perspectives.find((p) => p.id === perspectiveId) : null) ?? perspectives[0]
  return {
    id: spec.id,
    title: spec.title,
    background: spec.background,
    designIntent: spec.designIntent,
    reflection: spec.reflection,
    scenarios: { ...spec.scenarios, currentStatus },
    counterparties: { ...spec.counterparties },
    perspectives,
    activePerspectiveId: activePerspective.id,
    activePerspective,
  }
}

export function evaluateAllFormulaPrds(snapshot = {}, perspectiveMap = {}) {
  return FORMULA_PRD_IDS.map((id) => evaluateFormulaPrd(id, snapshot, perspectiveMap?.[id] ?? null))
}
