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
    title: '正交漂移分解与伪回归拦截 (Stambaugh–Kendall κ_P)',
    background: '揭穿 v1 移动锚跌下来迁就价格却伪造 0<ρ<1 的“慢熊伪回归”幻觉，区分价格主动修复与锚点坍塌。',
    scenarios: {
      whenToUse:
        '判别均值回归策略可交易性：仅当 Stambaugh–Kendall 二元修正后 κ_{P,adj} > 0、t 检验显著且无锚坍塌时放行。',
      whenForbidden: 'anchorCollapseDetected 为真或 κ_{P,adj} <= 0 时严禁任何左侧接针或逆势加仓。',
    },
    counterparties: {
      subject: '均值回归做多/做空交易者',
      object: '单边趋势推动方 (动量基金/强平瀑布)',
      valueTransfer: '在真实平稳区间，回归者收割过度偏离流动性溢价；在锚坍塌趋势，逆势者沦为趋势方的退出流动性。',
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
            '正交回归交易视角',
            validMr ? 'long-pin' : 'risk-neutral',
            validMr ? 1 : -1,
            x.kappaP,
            `κ_P=${x.kappaP !== null ? x.kappaP.toFixed(4) : '--'} · HL=${x.halfLifeBars?.toFixed(1) ?? '--'}`,
            validMr ? '价格存在真实主动回归拉力，允许按有限分位推导周期' : '伪回归或锚点同向坍塌，严禁盲目抄底/摸顶',
            1,
          ),
          makePerspective(
            'trend-predator',
            '趋势猎杀逆向视角',
            'long-gamma',
            -1,
            x.kappaP !== null ? -x.kappaP : null,
            `锚坍塌=${x.anchorCollapseDetected ? '是' : '否'}`,
            x.anchorCollapseDetected
              ? '锚追随价格坍塌，顺势追击胜率远高于左侧回归'
              : '处于平稳回归区，追突破易遭反复打脸',
            -1,
          ),
        ],
      }
    },
  },
  'ou-barrier-passage': {
    id: 'ou-barrier-passage',
    title: '对数坐标统一 OU 双吸收壁 Bernoulli 三对角穿越',
    background:
      '终结 v1 算术漂移与生成元分裂，在 y = ln P 常扩散坐标下以 Bernoulli 指数拟合同时精确求解 u(P) 与 m(P)。',
    scenarios: {
      whenToUse: '多空双向止盈前于止损命中率 u(P) = P(τ_T < τ_S) 与条件预期持仓时长 m(P) 统一计算。',
      whenForbidden: '区间边界排序违法或极低波动高 Péclet 病态溢出时触发求解器安全拒绝。',
    },
    counterparties: {
      subject: '双壁路径依赖期权/限价策略持有人',
      object: '吸收壁对手盘 (止盈流动性 / 止损强平盘口)',
      valueTransfer: '止盈壁与止损壁构成零和概率守恒 u + (1-u) = 1，决定策略期望净收益边界。',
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
            '多头触底回升视角',
            'long-pin',
            1,
            winBias,
            `u(P)=${ready ? (x.uTargetProb * 100).toFixed(1) + '%' : '--'} · E[τ]=${x.expectedBars?.toFixed(1) ?? '--'}`,
            '在 [Stop, Target] 走廊内评估真实先止盈后止损胜率',
            1,
          ),
          makePerspective(
            'short-top-seller',
            '空头见顶回落视角',
            'short-squeeze',
            -1,
            winBias !== null ? -winBias : null,
            `1-u=${ready ? ((1 - x.uTargetProb) * 100).toFixed(1) + '%' : '--'}`,
            '镜像切换边界方向，计算先跌破目标再触发上方止损的概率',
            -1,
          ),
          makePerspective(
            'risk-liquidator',
            '风控清算引擎视角',
            'risk-neutral',
            0,
            ready ? -(1 - x.uTargetProb) : null,
            `触壁守恒 u+(1-u)=1`,
            '监控止损壁吸收通量，防止高 Péclet 漂移下误判持仓周期',
            0,
          ),
        ],
      }
    },
  },
  'conditional-ladder-weights': {
    id: 'conditional-ladder-weights',
    title: '路径条件期望最优挂单权重 (嵌套停时圆锥 KKT w*)',
    background:
      '废除写死 [0.25, 0.35, 0.40] 与伪对角配权，建立 (2d+1) 态嵌套成交正定协方差并精确求解圆锥二次规划 KKT。',
    scenarios: {
      whenToUse: '多空双向 √P 限价梯队配权：联合触档概率、OU 后验胜率与资金费率毒流惩罚自动归零负期望档位。',
      whenForbidden: '全档边际期望 e_j <= 0 时强制阻断盲挂左侧单 (allBlocked=true)。',
    },
    counterparties: {
      subject: '被动限价挂单梯队提供方',
      object: '急跌/急涨知情毒流市价单 (Toxic Order Flow)',
      valueTransfer: '知情毒流专挑最深档位成交并打穿止损；条件最优权重通过自动归零深档切断逆向选择输血。',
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
            '条件最优挂单视角',
            'long-pin',
            1,
            avgWeight,
            `有效档位=${activeCnt}/${list.length}`,
            activeCnt === 0 ? '全档净期望 e_j <= 0，拒绝成为瀑布接盘流动性' : '仅向正边际期望档位分配风险预算权重',
            1,
          ),
          makePerspective(
            'toxic-flow-attacker',
            '毒流市价冲击视角',
            'long-gamma',
            -1,
            x.fundingRate !== null ? Math.abs(x.fundingRate) : null,
            `费率拥挤度=${x.fundingRate !== null ? (x.fundingRate * 1e4).toFixed(2) + 'bps' : '--'}`,
            '费率极端拥挤时深档最易被强平瀑布扫穿，需警惕逆向选择',
            -1,
          ),
        ],
      }
    },
  },
  'dual-physical-ledger': {
    id: 'dual-physical-ledger',
    title: '双物理账本 (CEX 永续做市 vs 链上 V3 对冲)',
    background: '严禁在 Binance 等 CEX 永续合约上虚构链上 Uniswap 手续费，按真实物理结算规则彻底隔离两套账本。',
    scenarios: {
      whenToUse:
        'cex-perp-mm 建模双边限价排队价差 + 8h 资金费率；onchain-v3-hedged 建模 V3 池费 - ΔV_exact - 对冲 Taker/Gas。',
      whenForbidden: '严禁在 CEX 默认模式混入 poolFeeTier 或 lpFeeTier 虚构收益。',
    },
    counterparties: {
      subject: '双边做市/中性对冲策略账户',
      object: '交易所永续资金费率对手方 / 链上套利聚合器',
      valueTransfer:
        'CEX 账本赚取被动点差与正向费率但承担排队逆向选择；链上账本赚池费但支付精确跳跃凸性与 Taker/Gas 成本。',
    },
    eval(x) {
      const ready = x.netCarryPerBar !== null
      const status = !ready ? 'missing-input' : x.netCarryPerBar <= 0 ? 'warning' : 'active'
      return {
        currentStatus: status,
        perspectives: [
          makePerspective(
            'cex-perp-mm',
            'CEX 永续做市账本视角',
            'short-gamma',
            x.netCarryPerBar >= 0 ? 1 : -1,
            x.netCarryPerBar,
            `模式=${x.ledgerMode} · 净收益=${ready ? (x.netCarryPerBar * 1e4).toFixed(2) + 'bps/bar' : '--'}`,
            '真实计提双边排队成交价差、Maker 费率、逆向选择与 8h 资金费率',
            1,
          ),
          makePerspective(
            'onchain-v3-hedged',
            '链上 V3 对冲账本视角',
            'long-gamma',
            x.netCarryPerBar >= 0 ? -1 : 1,
            x.bleedPerBar !== null && x.netCarryPerBar !== null ? x.netCarryPerBar - x.bleedPerBar : x.netCarryPerBar,
            `跳跃差分+Taker+Gas 显式扣减`,
            '对比链上真实跳跃无常损失与 CEX 对冲摩擦后的净留存',
            -1,
          ),
        ],
      }
    },
  },
  'tail-aware-woodbury': {
    id: 'tail-aware-woodbury',
    title: '全方差混合分布下尾 Woodbury 精度矩阵',
    background:
      '由两状态混合全方差公式导出 F^tail_exact = E[r_m²|C] - α·E[r_m|C]²，在 >1σ_YZ 崩盘帧精确压缩高 β^- 克隆标的。',
    scenarios: {
      whenToUse: '多资产截面组合轮动风控、识别高下尾共振克隆资产并保护真实低 β^- 负相关对冲标的。',
      whenForbidden: '资产样本长度不足 minSamples 或全部标的方差退化为零时回退不可用状态。',
    },
    counterparties: {
      subject: '组合风险预算分配引擎',
      object: '隐藏尾部高共振资产 (Crash-Resonant Beta)',
      valueTransfer: '防止高 β^- 假分散标的窃取多槽位杠杆预算，将稀缺保证金保留给真实分散化或反向对冲仓位。',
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
            '组合分散化配置视角',
            'risk-neutral',
            1,
            x.tailFactorShare !== null ? 1 - x.tailFactorShare : null,
            `压力帧=${x.crashFrameCount ?? '--'} · 降权标的=${penCnt}`,
            '在保持 O(Mk²) 精确 Woodbury 可逆前提下压缩下尾共振仓位',
            1,
          ),
          makePerspective(
            'crash-stress-auditor',
            '暴跌尾部压力测试视角',
            'short-squeeze',
            -1,
            x.tailFactorShare !== null ? -x.tailFactorShare : null,
            `尾部因子方差占比=${x.tailFactorShare !== null ? (x.tailFactorShare * 100).toFixed(1) + '%' : '--'}`,
            '聚焦 -1σ_YZ 崩盘帧，暴露平时零相关资产在危机中的同步跌穿风险',
            -1,
          ),
        ],
      }
    },
  },
}
