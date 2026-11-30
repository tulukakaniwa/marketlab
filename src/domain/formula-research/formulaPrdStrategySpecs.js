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
    background:
      '慢熊阴跌或单边趋势中移动成本锚本身持续下移，价格向均线靠拢往往是“均线追着价格跌”，朴素回归检验会误报抄底信号。',
    designIntent:
      '正交拆解价格主动回归项 κ_P 与成本锚顺向漂移项 κ_A，并执行二元 Stambaugh–Kendall 小样本自相关偏误修正。',
    reflection:
      '统计修正只能剔除历史样本偏误，无法预判监管冲击、基本面恶化或宏观流动性拐点；过去存在正回归不代表下一根不会单边破位。',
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
    background:
      '只看盈亏比不看止损距离与波动回归速度，容易把止损设在正常噪波内频繁扫损，或把止盈设在天际线上长期等不到成交。',
    designIntent:
      '在对数价格网格 y = ln P 上用 Bernoulli 指数流生成函数离散三对角系统，一次求解给定止损壁 S 与止盈壁 T 下的先触盈概率 u(P) 及期望持仓步数 m(P)。',
    reflection:
      '常系数 OU 假设持仓期内波动率 σ 与回归率 κ_P 恒定；实盘逼近止损位时往往伴随恐慌放量与波动率放大，理论 u(P) 只能作为乐观上限而非保底胜率。',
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
    background:
      '传统网格或倒金字塔挂单常给最深档分配最大仓位，结果温和震荡只吃到浅档薄利，遇到闪崩破位却把全部深档接满直接打穿止损。',
    designIntent:
      '基于嵌套触档停时链构造 (2d+1) 状态协方差与净边际期望，通过圆锥 KKT 二次规划自动把负期望深档权重压至 0。',
    reflection:
      '排队成交率与资金费拥挤度惩罚属于经验本构校准而非物理定律；真实盘口遭遇撤单潮或知情大单扫盘时，实际成交偏斜可能比历史校准更剧烈。',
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
    background:
      '不少策略回测把中心化永续合约和链上 AMM 池混用同一套费用假设，在永续回测里虚构链上池费，或在链上做市里漏算 Gas 与对冲滑点。',
    designIntent:
      '物理隔离中心化永续做市账本（排队点差 + Maker 返佣/费率 + 8h 资金费）与链上 V3 对冲账本（池费 - ΔV_exact - 对冲摩擦 - Gas）。',
    reflection:
      '即便分账核算，实盘仍受交易所撮合排队优先级、资金费率极端跳变、链上 MEV 三明治夹击及跨账户保证金隔离制约，纸面正净值不代表无摩擦套利。',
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
    background:
      '平静期看似低相关的多个山寨币或行业股，在市场急跌时往往同步跳水（尾部相关性趋近 1），按平静期协方差分散配仓形同虚设。',
    designIntent:
      '按正常态与崩盘态混合分布的全方差公式提取尾部增广因子方差 F^tail_exact，用 Woodbury 低秩逆矩阵快速压降下尾高贝塔标的联合仓位。',
    reflection:
      '历史下尾样本只能捕捉过去已经发生过的共振品种；遇到全新宏观冲击或跨市场连环清算时，历史上抗跌的资产也可能首次出现流动性枯竭同跌。',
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
