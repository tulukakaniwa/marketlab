import { computeSlotEquityValue } from './portfolioRotationWoodbury.js'

export const CRYPTO_MAJOR_SYMBOLS = Object.freeze([
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'LINKUSDT',
  'DOTUSDT',
  'UNIUSDT',
  'AAVEUSDT',
])

export const ROTATION_PRESETS = Object.freeze([
  Object.freeze({
    id: 'global-flagship',
    label: '全市场旗舰轮动 (18标的)',
    shortLabel: '全球跨资产',
    description: '加密核心 + 美股 AI 算力 + 港股/A股新能源龙头，跨市场回收闲置现金',
    symbols: [
      'BTCUSDT',
      'ETHUSDT',
      'SOLUSDT',
      'BNBUSDT',
      'LINKUSDT',
      'NVDA',
      'META',
      'TSLA',
      'AVGO',
      'MSFT',
      'AAPL',
      'AMZN',
      'QQQ',
      '0700.HK',
      '1810.HK',
      '3690.HK',
      '300750',
      '300308',
    ],
  }),
  Object.freeze({
    id: 'crypto-majors',
    label: '加密主流轮动 (12币种)',
    shortLabel: '加密12币',
    description: '12 大高流动性加密资产双向趋势突破 + √P 梯队反转轮动',
    symbols: CRYPTO_MAJOR_SYMBOLS,
  }),
  Object.freeze({
    id: 'crypto-intraday-1h',
    label: '加密1h日内轮动 (12币种)',
    shortLabel: '加密1h日内',
    market: '加密',
    interval: '1h',
    barsPerYear: 8760,
    description: '12 大高流动性 USDT 币种 1h 周期前缀因果双向截面轮动',
    symbols: CRYPTO_MAJOR_SYMBOLS,
  }),
  Object.freeze({
    id: 'crypto-intraday-15m',
    label: '加密15m日内轮动 (12币种)',
    shortLabel: '加密15m日内',
    market: '加密',
    interval: '15m',
    barsPerYear: 35040,
    description: '12 大高流动性 USDT 币种 15m 周期日内双向截面轮动',
    symbols: CRYPTO_MAJOR_SYMBOLS,
  }),
  Object.freeze({
    id: 'us-tech-leaders',
    label: '美股科技算力池 (10股)',
    shortLabel: '美股科技',
    description: '美股科技巨头与指数 ETF 双向收敛突破 + 回调梯队轮动',
    symbols: ['NVDA', 'META', 'TSLA', 'AVGO', 'MSFT', 'AAPL', 'AMZN', 'GOOG', 'QQQ', 'SPY'],
  }),
  Object.freeze({
    id: 'cn-hk-growth',
    label: 'A股+港股核心龙头 (14股)',
    shortLabel: 'A+H龙头',
    description: 'A股光模块/锂电/制造与港股科技龙头多标的资金轮动',
    symbols: [
      '0700.HK',
      '1810.HK',
      '3690.HK',
      '9988.HK',
      '1211.HK',
      '300750',
      '300308',
      '300502',
      '002594',
      '002371',
      '601899',
      '600519',
      '300274',
      '688256',
    ],
  }),
])

/**
 * Bidirectional candidate scorer:
 *   score = max(0, (E[DirectionalReturn_k] - 2 * f) / H_bars,k)
 */
export function scoreRotationCandidate(signal, feeRate = 0.001) {
  if (!signal || !(signal.signalClose > 0)) return 0
  const horizonBars = positive(signal.horizonBars) ?? positive(signal.horizonSessions)
  if (!horizonBars) return 0
  const refTarget = positive(signal.targetPrice) ?? positive(signal.displayTarget)
  let expectedUpside = 0
  if (Number.isFinite(signal.expectedUpside)) {
    expectedUpside = Math.max(0, signal.expectedUpside)
  } else if (refTarget) {
    expectedUpside =
      signal.side === 'sell'
        ? Math.max(0, (signal.signalClose - refTarget) / signal.signalClose)
        : Math.max(0, refTarget / signal.signalClose - 1)
  }
  const safeFee = Number.isFinite(feeRate) && feeRate >= 0 ? feeRate : 0
  return Math.max(0, (expectedUpside - 2 * safeFee) / horizonBars)
}

export function buildAlignedCausalReturnMatrix(prepared, allDates) {
  return prepared.map((asset) => {
    const returns = new Array(allDates.length).fill(null)
    for (let dIdx = 0; dIdx < allDates.length; dIdx += 1) {
      const barIdx = asset.indexByDate.get(allDates[dIdx])
      if (barIdx !== undefined && barIdx > 0) {
        const cur = asset.rows[barIdx]?.close
        const prev = asset.rows[barIdx - 1]?.close
        if (Number.isFinite(cur) && Number.isFinite(prev) && cur > 0 && prev > 0) {
          returns[dIdx] = Math.log(cur / prev)
        }
      }
    }
    return { symbol: asset.symbol, returns }
  })
}

export function buildWoodburyDiagnostics({
  enabled,
  factorModel,
  prepared,
  openPositions,
  totalEquity,
  rerankedCount = 0,
}) {
  if (!enabled || !factorModel || factorModel.status !== 'ready') {
    return {
      enabled: Boolean(enabled),
      status: 'unavailable',
      rank: 0,
      assetCount: prepared.length,
      sampleCount: 0,
      factorNames: [],
      factorVarianceShare: null,
      idiosyncraticVarianceShare: null,
      portfolioBarVol: null,
      effectiveDiversificationRatio: null,
      rerankedCount,
      precisionAdjustedScores: [],
      tailBetaMap: {},
      crashFrameCount: 0,
      tailFactorVarianceShare: 0,
      penaltyAppliedSymbols: [],
    }
  }
  const M = prepared.length
  let weights = prepared.map((asset) => {
    const pos = openPositions.get(asset.symbol)
    if (!pos || !(totalEquity > 0)) return 0
    const mag = computeSlotEquityValue(pos, asset.lastClose) / totalEquity
    return pos.side === 'sell' ? -mag : mag
  })
  const wSum = weights.reduce((s, x) => s + Math.abs(x), 0)
  if (!(wSum > 1e-12)) weights = new Array(M).fill(1 / M)

  const decomp = factorModel.operator.decomposeVariance(weights)
  const portfolioBarVol = decomp?.portfolioVol ?? null
  let weightedAssetVol = 0
  for (let i = 0; i < M; i += 1) {
    weightedAssetVol += Math.abs(weights[i]) * Math.sqrt(Math.max(0, decomp.assetTotalVars[i]))
  }
  const effectiveDiversificationRatio = portfolioBarVol > 1e-12 ? weightedAssetVol / portfolioBarVol : 1
  const precisionAdjustedScores = factorModel.assetBreakdown.map((b, i) => ({
    symbol: b.symbol,
    loading1: b.loadings[0] ?? 0,
    loading2: b.loadings[1] ?? 0,
    tailBeta: b.tailBeta ?? factorModel.tailBetaMap?.[b.symbol] ?? 0,
    idiosyncraticVar: b.idiosyncraticVar,
    precisionDiag: factorModel.operator.precisionDiag[i],
    rSquared: b.rSquared,
  }))

  return {
    enabled: true,
    status: 'ready',
    rank: factorModel.rank,
    assetCount: factorModel.assetCount,
    sampleCount: factorModel.sampleCount,
    factorNames: factorModel.factorNames,
    factorVarianceShare: factorModel.factorVarianceShare,
    idiosyncraticVarianceShare: factorModel.idiosyncraticVarianceShare,
    portfolioBarVol,
    effectiveDiversificationRatio,
    rerankedCount,
    precisionAdjustedScores,
    tailBetaMap: factorModel.tailBetaMap ?? {},
    crashFrameCount: factorModel.crashFrameCount ?? 0,
    tailFactorVarianceShare: factorModel.tailFactorVarianceShare ?? 0,
    penaltyAppliedSymbols: factorModel.penaltyAppliedSymbols ?? [],
  }
}

export function summarizePortfolioRotation({
  prepared,
  closedTrades,
  openPositions,
  equityCurve,
  maxDrawdown,
  avgUtilization,
  maxSlots,
  feeRate,
  woodburyDiagnostics = null,
}) {
  const finalEquity = equityCurve.at(-1)?.equity ?? 1
  const totalNetReturn = finalEquity - 1
  const benchmarkReturn = (equityCurve.at(-1)?.benchmarkEquity ?? 1) - 1

  const startMs = Date.parse(equityCurve[0]?.date)
  const endMs = Date.parse(equityCurve.at(-1)?.date)
  const years =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs ? (endMs - startMs) / (365.25 * 86400_000) : 1
  const cagr = years > 0 && finalEquity > 0 ? Math.pow(finalEquity, 1 / years) - 1 : 0

  const barReturns = []
  for (let i = 1; i < equityCurve.length; i += 1) {
    const prev = equityCurve[i - 1].equity
    if (prev > 0) barReturns.push(equityCurve[i].equity / prev - 1)
  }
  const meanBar = barReturns.length ? barReturns.reduce((s, x) => s + x, 0) / barReturns.length : 0
  const varBar =
    barReturns.length > 1
      ? barReturns.reduce((s, x) => s + (x - meanBar) * (x - meanBar), 0) / (barReturns.length - 1)
      : 0
  const barsPerYearFallback = prepared[0]?.barsPerYear ?? 252
  const sessionsPerYear = years > 0 ? equityCurve.length / years : barsPerYearFallback
  const annualVol = Math.sqrt(varBar * sessionsPerYear)
  const sharpe = annualVol > 1e-6 ? (meanBar * sessionsPerYear) / annualVol : 0

  const wins = closedTrades.filter((t) => t.rawNetReturn > 0)
  const losses = closedTrades.filter((t) => t.rawNetReturn <= 0)
  const winSum = wins.reduce((s, t) => s + t.portfolioContribution, 0)
  const lossAbs = Math.abs(losses.reduce((s, t) => s + t.portfolioContribution, 0))
  const splitIdx = equityCurve.length >= 10 ? Math.floor(equityCurve.length * 0.5) : null
  const splitDate = splitIdx !== null ? equityCurve[splitIdx]?.date : null
  const oosBaseEq = splitIdx !== null ? (equityCurve[splitIdx - 1]?.equity ?? 1) : 1
  const oosBenchBase = splitIdx !== null ? (equityCurve[splitIdx - 1]?.benchmarkEquity ?? 1) : 1
  const oosNetReturn = splitIdx !== null && oosBaseEq > 0 ? finalEquity / oosBaseEq - 1 : null
  const oosBenchmarkReturn =
    splitIdx !== null && oosBenchBase > 0 ? (equityCurve.at(-1)?.benchmarkEquity ?? 1) / oosBenchBase - 1 : null
  const oosTrades = splitDate ? closedTrades.filter((t) => String(t.entryDate) >= String(splitDate)) : []
  const expectancyBps = closedTrades.length
    ? (closedTrades.reduce((s, t) => s + t.rawNetReturn, 0) / closedTrades.length) * 10000
    : null

  const bySymbol = new Map(
    prepared.map((a) => [
      a.symbol,
      {
        symbol: a.symbol,
        label: a.label,
        market: a.market,
        trades: 0,
        wins: 0,
        netContribution: 0,
        active: openPositions.has(a.symbol),
      },
    ]),
  )
  for (const t of closedTrades) {
    const rec = bySymbol.get(t.symbol)
    if (!rec) continue
    rec.trades += 1
    if (t.rawNetReturn > 0) rec.wins += 1
    rec.netContribution += t.portfolioContribution
  }
  const attribution = [...bySymbol.values()].sort((a, b) => b.netContribution - a.netContribution)

  const activeHoldings = []
  for (const asset of prepared) {
    const pos = openPositions.get(asset.symbol)
    if (!pos) continue
    const side = pos.side === 'sell' ? 'sell' : 'buy'
    const gross =
      side === 'sell' ? (pos.entryPrice - asset.lastClose) / pos.entryPrice : asset.lastClose / pos.entryPrice - 1
    activeHoldings.push({
      symbol: asset.symbol,
      label: asset.label,
      legLabel: pos.legLabel,
      side,
      entryDate: pos.entryDate,
      entryPrice: pos.entryPrice,
      markPrice: asset.lastClose,
      slotWeight: pos.slotWeight,
      unrealizedReturn: gross - (pos.feeDrag ?? feeRate),
    })
  }

  return {
    status: 'ready',
    claimClass: 'scenario-proxy',
    executionAuthority: 'none',
    assetCount: prepared.length,
    maxSlots,
    feeRate,
    startDate: equityCurve[0]?.date ?? '',
    endDate: equityCurve.at(-1)?.date ?? '',
    years,
    summary: {
      totalNetReturn,
      benchmarkReturn,
      cagr,
      annualVol,
      sharpe,
      calmar: maxDrawdown < -1e-4 ? cagr / Math.abs(maxDrawdown) : null,
      maxDrawdown,
      avgUtilization,
      closedCount: closedTrades.length,
      winRate: closedTrades.length ? wins.length / closedTrades.length : null,
      profitFactor: lossAbs > 0 ? winSum / lossAbs : wins.length > 0 ? Infinity : null,
      expectancyBps,
      oosNetReturn,
      oosBenchmarkReturn,
      oosTradeCount: oosTrades.length,
      activeCount: activeHoldings.length,
    },
    equityCurve,
    attribution,
    activeHoldings,
    closedTrades,
    recentTrades: closedTrades.slice(-32).reverse(),
    woodburyDiagnostics,
  }
}

export function emptyPortfolioResult() {
  return {
    status: 'empty',
    claimClass: 'scenario-proxy',
    executionAuthority: 'none',
    assetCount: 0,
    maxSlots: 0,
    feeRate: 0.001,
    startDate: '',
    endDate: '',
    years: 0,
    summary: {
      totalNetReturn: 0,
      benchmarkReturn: 0,
      cagr: 0,
      annualVol: 0,
      sharpe: 0,
      calmar: null,
      maxDrawdown: 0,
      avgUtilization: 0,
      closedCount: 0,
      winRate: null,
      profitFactor: null,
      expectancyBps: null,
      oosNetReturn: null,
      oosBenchmarkReturn: null,
      oosTradeCount: 0,
      activeCount: 0,
    },
    equityCurve: [],
    attribution: [],
    activeHoldings: [],
    closedTrades: [],
    recentTrades: [],
    woodburyDiagnostics: null,
  }
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
