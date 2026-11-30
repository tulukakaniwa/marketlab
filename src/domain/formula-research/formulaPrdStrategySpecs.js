export function makePerspective(id, label, polarity, pnlSign, liveEdge, exposure, tacticalVerdict, surfacePolarity) {
  return {
    id,
    label,
    polarity,
    pnlSign,
    liveEdge: liveEdge !== null && Number.isFinite(liveEdge) ? liveEdge : null,
    exposure,
    tacticalVerdict,
    surfacePolarity,
  }
}

export const STRATEGY_PRD_ENTRIES = {
  'orthogonal-mean-reversion': {
    id: 'orthogonal-mean-reversion',
    title: '正交漂移分解与伪回归过滤 (Stambaugh–Kendall κ_P)',
    background: '拆分对数价格变动与成本锚漂移，过滤单边下跌中移动锚下移造成的表观回归偏差。',
    scenarios: {
      whenToUse:
        '均值回归准入检验：仅在 Stambaugh–Kendall 偏误修正后 κ_{P,adj} > 0、t 统计量达标且无锚点同向漂移时启用。',
      whenForbidden: 'anchorCollapseDetected 为真或 κ_{P,adj} <= 0 时停用逆势挂单。',
    },
    counterparties: {
      subject: '均值回归方向决策视角',
      object: '单边趋势延续风险视角',
      valueTransfer: '平稳区间内价格向成本锚收敛；单边趋势中成本锚随价格同向移动，逆势头寸面临持续浮亏。',
    },
    eval(x) {
      const ready = x.kappaP !== null
      const validMr = ready && x.kappaP > 0 && !x.anchorCollapseDetected
      const status = !ready ? 'missing-input' : x.anchorCollapseDetected || x.kappaP <= 0 ? 'blocked' : 'active'
      return {
        currentStatus: status,
        perspectives: [
          makePerspective(
            'mr-trader',
            '均值回归视角',
            validMr ? 'long-pin' : 'risk-neutral',
            validMr ? 1 : -1,
            x.kappaP,
            `κ_P=${x.kappaP !== null ? x.kappaP.toFixed(4) : '--'} · HL=${x.halfLifeBars?.toFixed(1) ?? '--'}`,
            validMr ? '价格回归项显著为正，可按分位推导参考恢复周期' : '未检出有效回归或成本锚同向移动，暂停左侧入场',
            1,
          ),
          makePerspective(
            'trend-predator',
            '顺势延续视角',
            'long-gamma',
            -1,
            x.kappaP !== null ? -x.kappaP : null,
            `锚同向漂移=${x.anchorCollapseDetected ? '是' : '否'}`,
            x.anchorCollapseDetected
              ? '成本锚随价格同向移动，顺势方向优于逆势回归'
              : '处于均值回归区间，追涨杀跌易受双向磨损',
            -1,
          ),
        ],
      }
    },
  },
  'ou-barrier-passage': {
    id: 'ou-barrier-passage',
    title: '对数坐标 OU 双吸收壁三对角求解',
    background: '在均匀对数价格网格 y = ln P 上采用 Bernoulli 指数差分同步求解触壁概率 u(P) 与条件期望步数 m(P)。',
    scenarios: {
      whenToUse: '给定止损壁 S 与止盈壁 T 时，估计先触及目标壁的概率 u(P) 及预期持仓 K 线数 m(P)。',
      whenForbidden: '边界顺序不合法或扩散项退化导致三对角条件数异常时返回不可用。',
    },
    counterparties: {
      subject: '双边界限价持仓方',
      object: '止盈与止损成交对手盘',
      valueTransfer: '上壁与下壁命中概率满足 u + (1-u) = 1，决定扣费后的条件期望净值。',
    },
    eval(x) {
      const ready = x.uTargetProb !== null
      const status = !ready ? 'missing-input' : x.uTargetProb < 0.45 ? 'warning' : 'active'
      const winBias = ready ? 2 * x.uTargetProb - 1 : null
      return {
        currentStatus: status,
        perspectives: [
          makePerspective(
            'long-dip-buyer',
            '多头触壁视角',
            'long-pin',
            1,
            winBias,
            `u(P)=${ready ? (x.uTargetProb * 100).toFixed(1) + '%' : '--'} · E[τ]=${x.expectedBars?.toFixed(1) ?? '--'}`,
            '在 [Stop, Target] 区间内评估先触及止盈壁的概率',
            1,
          ),
          makePerspective(
            'short-top-seller',
            '空头触壁视角',
            'short-squeeze',
            -1,
            winBias !== null ? -winBias : null,
            `1-u=${ready ? ((1 - x.uTargetProb) * 100).toFixed(1) + '%' : '--'}`,
            '按对数倒数对称关系评估空头先触及下方目标壁的概率',
            -1,
          ),
          makePerspective(
            'risk-liquidator',
            '止损风控视角',
            'risk-neutral',
            0,
            ready ? -(1 - x.uTargetProb) : null,
            `触壁守恒 u+(1-u)=1`,
            '跟踪止损侧触壁概率与持仓步数预期',
            0,
          ),
        ],
      }
    },
  },
  'conditional-ladder-weights': {
    id: 'conditional-ladder-weights',
    title: '路径条件期望最优挂单权重 (嵌套停时 KKT w*)',
    background: '构造嵌套停时事件的 (2d+1) 状态协方差矩阵，求解非负约束二次规划分配各档限价单权重。',
    scenarios: {
      whenToUse: '多空 √P 限价梯队配权：结合触档概率、触壁胜率与费率拥挤度折减，将负期望档位权重置零。',
      whenForbidden: '全部档位边际期望 e_j <= 0 时不生成挂单 (allBlocked=true)。',
    },
    counterparties: {
      subject: '被动限价挂单方',
      object: '主动市价成交方 (Order Flow)',
      valueTransfer: '急跌/急涨行情中深档更易成交且面临止损风险；将负期望深档置零可降低逆向选择损耗。',
    },
    eval(x) {
      const list = Array.isArray(x.rungs) ? x.rungs : []
      const activeCnt = list.filter((r) => (r.weight ?? r.makerWeight ?? 0) > 0).length
      const status =
        list.length === 0
          ? 'missing-input'
          : activeCnt === 0
            ? 'blocked'
            : activeCnt < list.length
              ? 'warning'
              : 'active'
      const avgWeight =
        list.length > 0 ? list.reduce((s, r) => s + (r.weight ?? r.makerWeight ?? 0), 0) / list.length : null
      return {
        currentStatus: status,
        perspectives: [
          makePerspective(
            'conditional-maker',
            '被动挂单视角',
            'long-pin',
            1,
            avgWeight,
            `有效档位=${activeCnt}/${list.length}`,
            activeCnt === 0 ? '各档净期望 e_j <= 0，暂停限价挂单' : '仅对正边际期望档位分配权重',
            1,
          ),
          makePerspective(
            'toxic-flow-attacker',
            '逆向成交风险视角',
            'long-gamma',
            -1,
            x.fundingRate !== null ? Math.abs(x.fundingRate) : null,
            `费率偏离=${x.fundingRate !== null ? (x.fundingRate * 1e4).toFixed(2) + 'bps' : '--'}`,
            '资金费率显著拥挤时深档逆向成交风险上升，宜收缩挂单深度',
            -1,
          ),
        ],
      }
    },
  },
  'dual-physical-ledger': {
    id: 'dual-physical-ledger',
    title: '双账本核算 (CEX 永续做市 vs 链上 V3 对冲)',
    background: '区分中心化永续合约与链上集中流动性的真实费用结构，分别独立核算成本与利差。',
    scenarios: {
      whenToUse:
        'cex-perp-mm 核算排队点差、Maker 费率与 8h 资金费率；onchain-v3-hedged 核算池费、ΔV_exact 与对冲摩擦。',
      whenForbidden: '不在中心化永续合约模拟中计入链上流动性池手续费。',
    },
    counterparties: {
      subject: '做市 / 中性对冲账户',
      object: '永续合约资金费对手方 / 链上套利交易者',
      valueTransfer: 'CEX 账户获取点差与资金费但承担逆向成交；链上账户获取池费但承担再平衡损耗与 Gas。',
    },
    eval(x) {
      const ready = x.netCarryPerBar !== null
      const status = !ready ? 'missing-input' : x.netCarryPerBar <= 0 ? 'warning' : 'active'
      return {
        currentStatus: status,
        perspectives: [
          makePerspective(
            'cex-perp-mm',
            'CEX 永续做市视角',
            'short-gamma',
            x.netCarryPerBar >= 0 ? 1 : -1,
            x.netCarryPerBar,
            `模式=${x.ledgerMode} · 净值=${ready ? (x.netCarryPerBar * 1e4).toFixed(2) + 'bps/bar' : '--'}`,
            '计入排队点差、Maker 费率、逆向选择折减与 8h 资金费率',
            1,
          ),
          makePerspective(
            'onchain-v3-hedged',
            '链上 V3 对冲视角',
            'long-gamma',
            x.netCarryPerBar >= 0 ? -1 : 1,
            x.bleedPerBar !== null && x.netCarryPerBar !== null ? x.netCarryPerBar - x.bleedPerBar : x.netCarryPerBar,
            `扣减 ΔV_exact + Taker + Gas`,
            '比较链上池费与跳跃再平衡损耗及对冲摩擦后的净留存',
            -1,
          ),
        ],
      }
    },
  },
  'tail-aware-woodbury': {
    id: 'tail-aware-woodbury',
    title: '混合分布下尾 Woodbury 精度矩阵',
    background: '按两状态混合分布全方差公式计算尾部因子方差 F^tail_exact，在下尾压力样本中下调高同向波动标的权重。',
    scenarios: {
      whenToUse: '多标的轮动组合的尾部共线性降权与低相关资产筛选。',
      whenForbidden: '有效样本数低于 minSamples 或截面方差退化时返回不可用。',
    },
    counterparties: {
      subject: '组合权重分配视图',
      object: '尾部压力情景审视视图',
      valueTransfer: '下调下跌期高同向标的权重占比，避免多槽位集中暴露于同一尾部因子。',
    },
    eval(x) {
      const ready = x.wb?.status === 'ready' || x.crashFrameCount !== null
      const status = !ready ? 'missing-input' : (x.crashFrameCount ?? 0) > 0 ? 'warning' : 'active'
      const penCnt = Array.isArray(x.wb?.penaltyAppliedSymbols) ? x.wb.penaltyAppliedSymbols.length : 0
      return {
        currentStatus: status,
        perspectives: [
          makePerspective(
            'portfolio-allocator',
            '组合配置视角',
            'risk-neutral',
            1,
            x.tailFactorShare !== null ? 1 - x.tailFactorShare : null,
            `压力帧=${x.crashFrameCount ?? '--'} · 降权标的=${penCnt}`,
            '通过 O(Mk²) Woodbury 精度矩阵更新压缩下尾同向暴露',
            1,
          ),
          makePerspective(
            'crash-stress-auditor',
            '尾部压力检验视角',
            'short-squeeze',
            -1,
            x.tailFactorShare !== null ? -x.tailFactorShare : null,
            `尾部因子占比=${x.tailFactorShare !== null ? (x.tailFactorShare * 100).toFixed(1) + '%' : '--'}`,
            '检视超过 -1σ_YZ 下跌帧中的跨标的同步回撤比例',
            -1,
          ),
        ],
      }
    },
  },
}
