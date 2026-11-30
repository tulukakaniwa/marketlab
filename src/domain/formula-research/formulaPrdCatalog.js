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
    title: '左截断无关市场状态与 Yang-Zhang 波动率',
    background: '根治 v1 滚动 sqrt(index+1) 窗口受历史截断长度影响及收盘波动率忽略影线插针/跳空的失真。',
    scenarios: {
      whenToUse: '任意周期 K 线状态估计、Kish N_eff 有效样本加权、跨 bar 跳空与长影线极差能量度量。',
      whenForbidden: '全量历史成交量长期归零且行情停盘冻结时，仅保留等权近端记忆，禁止做高杠杆定价。',
    },
    counterparties: {
      subject: '高频/日内量价状态估计器',
      object: '被动盘口流动性与跨期跳空噪声',
      valueTransfer: '将影线插针与隔夜跳空能量准确折算入 sigma_YZ，防止低估尾部风险而向跳空对手盘送钱。',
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
            '回归均衡视角',
            'long-pin',
            1,
            edge,
            `N_eff=${x.nEff?.toFixed(1) ?? '--'} · σ_YZ=${x.annualVol ? (x.annualVol * 100).toFixed(1) + '%' : '--'}`,
            x.costDist !== null && x.costDist < 0
              ? '折价低于左截断无关锚，等待主动回归'
              : '溢价高于成本锚，警惕高估回调',
            1,
          ),
          makePerspective(
            'range-risk-auditor',
            '极差风控视角',
            'risk-neutral',
            0,
            x.sigmaBar !== null ? -x.sigmaBar : null,
            `σ_bar=${x.sigmaBar ? (x.sigmaBar * 100).toFixed(2) + '%' : '--'}`,
            '以 Yang-Zhang 极差底垫约束最大单笔杠杆',
            0,
          ),
          makePerspective(
            'momentum-chaser',
            '顺势追击视角',
            'long-gamma',
            -1,
            x.costDist,
            `偏离=${x.costDist !== null ? (x.costDist * 100).toFixed(2) + '%' : '--'}`,
            '若放量远离成本锚且锚同步追随，顺势优先于左侧抄底',
            -1,
          ),
        ],
      }
    },
  },
  'exponential-delta-bands': {
    id: 'exponential-delta-bands',
    title: '全域无奇点指数律 GetDelta 正逆双射',
    background: '消灭旧版 Padé (1+ω)²/(1-ω)² 在 ω >= 1 极端高波暴跌区归零爆炸失明的致命奇点。',
    scenarios: {
      whenToUse: '全市场周期波动带边界定价 [P_low, P_high]、区间宽度反演隐含波动率 σ_implied 与多空对偶映射。',
      whenForbidden: '禁止在无参数 z < 1 的非法域调用；单向流动性枯竭且无双边报价时不做窄带做市。',
    },
    counterparties: {
      subject: '指数波动带做市/定价方',
      object: '区间突破买权方 (Taker / 波动率多头)',
      valueTransfer: '做市方设定 [C/r_T, C·r_T] 边界出售有限波动率预算，突破方支付价差换取越界凸性收益。',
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
            '多头波动带视角',
            'short-gamma',
            1,
            width !== null ? width * 0.25 : null,
            `r_T 带宽=${width !== null ? (width * 100).toFixed(2) + '%' : '--'}`,
            '在指数带内高抛低吸，ω>=1 时仍保持有界闭合',
            1,
          ),
          makePerspective(
            'short-dual-mirror',
            '空头 (1-d) 对偶视角',
            'short-squeeze',
            -1,
            width !== null ? -width * 0.25 : null,
            `对称带 [${x.deltaLow?.toFixed(2) ?? '--'}, ${x.deltaHigh?.toFixed(2) ?? '--'}]`,
            '通过 d -> 1-d 精确镜像反转多空区间锚点',
            -1,
          ),
          makePerspective(
            'vol-arbitrageur',
            '隐含波动率反演视角',
            'long-gamma',
            1,
            x.annualVol,
            `ω=${x.omega !== null ? x.omega.toFixed(3) : '--'}`,
            '用 ln(r/z)/(4√τ) 反演市场真实隐含波动率与斜率',
            0,
          ),
        ],
      }
    },
  },
  'exact-convexity-bleed': {
    id: 'exact-convexity-bleed',
    title: 'Meyer–Itô–Lévy 精确 Bregman 跳跃与死区流血',
    background:
      '废除纯局部二阶泰勒近似与拍脑袋指数衰减，以 C¹ 凹价值 Bregman 差分 ΔV_exact 与高斯死区精确超越积分 Ψ(η) 计提流血。',
    scenarios: {
      whenToUse: '主动做市/LP 对冲流血评估、区分连续扩散无套利死区衰减 Ψ(f/σ_diff) 与跨边界跳跃尾部有限差分损失。',
      whenForbidden: '单边暴走破界行情中禁止假设套利死区继续免疫真实跳跃无常损失。',
    },
    counterparties: {
      subject: '被动做市 / 负凸性卖权方 (Short Gamma)',
      object: '知情套利者 / 跳跃突破方 (Long Gamma)',
      valueTransfer: '做市方承担 -ΔV_exact 负凸性流血补贴套利者与趋势冲击；唯有真实价差+费率覆盖流血方能盈利。',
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
            '被动做市收租方 (Short Gamma)',
            'short-gamma',
            -1,
            makerEdge,
            `净租-流血=${makerEdge !== null ? (makerEdge * 1e4).toFixed(2) + 'bps' : '--'}`,
            makerEdge !== null && makerEdge > 0
              ? '扩散死区保护有效，净租覆盖负凸性流血'
              : '跳跃流血反噬租金，应立刻撤退或对冲',
            1,
          ),
          makePerspective(
            'taker-long-gamma',
            '突破猎手买权方 (Long Gamma)',
            'long-gamma',
            1,
            takerEdge,
            `捕获凸性=${x.bleedPerBar !== null ? (x.bleedPerBar * 1e4).toFixed(2) + 'bps' : '--'}`,
            '当单 bar 跳空击穿死区边界时，正凸性买方收割被动盘口',
            -1,
          ),
          makePerspective(
            'risk-liquidator',
            '风控清算审计视角',
            'risk-neutral',
            0,
            x.bleedPerBar !== null ? -x.bleedPerBar : null,
            `Bregman ΔV>=0`,
            '严格按 ΔV_exact 非负有限差分计提极端尾部保证金',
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
