export const CHART_STRATEGY_CATALOG = Object.freeze([
  Object.freeze({
    id: 'off',
    scope: 'all',
    label: '关闭策略',
    shortLabel: '关闭',
    role: '仅展示基础 K 线、成本带与公式图层',
  }),
  Object.freeze({
    id: 'structural-repair',
    scope: 'daily',
    label: '结构低吸修复',
    shortLabel: '结构低吸',
    role: '非空头瀑布下折价触及成本下沿 + 单调 AR 均值回归 + 止跌阳线 + 赔率≥1.6R → 有限分位修复止盈',
  }),
  Object.freeze({
    id: 'vol-breakout',
    scope: 'daily',
    label: '压缩顺势突破',
    shortLabel: '压缩突破',
    role: '双周期成本锚多头对齐 + 突破成本上沿 → 不设硬性止盈上限，沿收盘跌破自适应成本下沿完整跟踪右尾趋势',
  }),
  Object.freeze({
    id: 'overextension-fade',
    scope: 'daily',
    label: '溢价衰竭高抛',
    shortLabel: '溢价高抛',
    role: '空头反弹触及成本上沿或极端透支溢价 + 上影阴线失速 + 赔率≥1.6R → 回归成本中枢',
  }),
  Object.freeze({
    id: 'regime-combo',
    scope: 'daily',
    label: '趋势与回归切换',
    shortLabel: '状态切换',
    role: '双周期成本锚分流：顺势期运行压缩突破跟踪趋势，回撤期运行结构低吸',
  }),
  Object.freeze({
    id: 'lp-carry-hybrid',
    scope: 'daily',
    label: '区间做市+趋势',
    shortLabel: 'LP做市+趋势',
    role: '收敛震荡期运行对冲型集中流动性，突破上轨撤池转入趋势跟踪与 √P 梯队低吸',
  }),
  Object.freeze({
    id: 'intraday-pin-sniper',
    scope: 'intraday',
    label: '日内偏离承接',
    shortLabel: '偏离承接',
    role: '5m/15m 非单边下跌环境下触及 GetDelta.low + 支撑区 + 下影线 → √P 三档限价承接至 q≈0.68 分位',
  }),
  Object.freeze({
    id: 'session-squeeze-breakout',
    scope: 'intraday',
    label: '时段压缩突破',
    shortLabel: '时段压缩突破',
    role: 'invertDeltaBand 同时间槽 ≤25% 低波收敛 + 双锚对齐 + 放量破轨 → 顺势跟踪 + 结算前衰减约束',
  }),
  Object.freeze({
    id: 'intraday-lp-hybrid',
    scope: 'intraday',
    label: '日内做市+趋势',
    shortLabel: '做市+趋势',
    role: '双 Session VWAP 收敛且净利差 > 1.15×凸性损耗时运行双边做市，破轨转突破，急跌偏离转限价承接',
  }),
])

const VALID_IDS = new Set(CHART_STRATEGY_CATALOG.map((item) => item.id))
const CATALOG_BY_ID = new Map(CHART_STRATEGY_CATALOG.map((item) => [item.id, item]))

export function normalizeChartStrategyId(value) {
  return VALID_IDS.has(value) ? value : 'off'
}

export function isIntradayChartStrategyId(value) {
  return CATALOG_BY_ID.get(normalizeChartStrategyId(value))?.scope === 'intraday'
}

export function resolveScopedChartStrategyId(value, { isIntraday = false } = {}) {
  const id = normalizeChartStrategyId(value)
  const entry = CATALOG_BY_ID.get(id)
  if (!entry || entry.scope === 'all') return id
  const expectedScope = isIntraday ? 'intraday' : 'daily'
  if (entry.scope === expectedScope) return id
  if (id === 'intraday-lp-hybrid' && !isIntraday) return 'lp-carry-hybrid'
  if (id === 'lp-carry-hybrid' && isIntraday) return 'intraday-lp-hybrid'
  return 'off'
}
