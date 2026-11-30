import { resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { buildFormulaPath } from '../formula-research/path/formulaPath.js'
import { buildMarketStatePath } from '../market-data/cost.js'
import { analyzeIntradayMicrostructure } from '../market-data/intradayMicrostructure.js'
import { evaluateChartStrategy, normalizeChartStrategyId } from './chartStrategyEngine.js'
import { buildMacroCostPath, detectStrategySignalAt } from './chartStrategySignals.js'
import {
  buildCausalSlotImpliedVolQuantiles,
  detectIntradayPinSniperSignalAt,
  detectSqueezeBreakoutSignalAt,
} from './intradayStrategySignals.js'
import { evaluatePortfolioRotation } from './portfolioRotationEngine.js'

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Compute Expectancy, Payoff Ratio, Profit Factor, Sharpe & Drawdown over a slice of closed trades and equity curve.
 */
export function summarizeTradeExpectancy({
  trades = [],
  equitySeries = [],
  benchmarkStart = null,
  benchmarkEnd = null,
  barsPerYear = 252,
} = {}) {
  const closedCount = trades.length
  const netReturns = trades.map((t) =>
    Number.isFinite(t.netReturn) ? t.netReturn : Number.isFinite(t.rawNetReturn) ? t.rawNetReturn : 0,
  )
  const wins = netReturns.filter((r) => r > 0)
  const losses = netReturns.filter((r) => r <= 0)
  const grossWinSum = wins.reduce((s, r) => s + r, 0)
  const grossLossAbs = Math.abs(losses.reduce((s, r) => s + r, 0))
  const avgWin = wins.length > 0 ? grossWinSum / wins.length : null
  const avgLossAbs = losses.length > 0 ? grossLossAbs / losses.length : null
  const winRate = closedCount > 0 ? wins.length / closedCount : null
  const payoffRatio = avgWin !== null && avgLossAbs !== null && avgLossAbs > 1e-12 ? avgWin / avgLossAbs : null
  const profitFactor = grossLossAbs > 1e-12 ? grossWinSum / grossLossAbs : wins.length > 0 ? Infinity : null
  const meanTradeNet = closedCount > 0 ? netReturns.reduce((s, r) => s + r, 0) / closedCount : null
  const expectancyBps = meanTradeNet !== null ? meanTradeNet * 10000 : null

  let compoundedFromTrades = 1
  for (const r of netReturns) compoundedFromTrades *= 1 + r

  let totalNetReturn = compoundedFromTrades - 1
  let maxDrawdown = 0
  let sharpe = 0
  if (Array.isArray(equitySeries) && equitySeries.length >= 2 && positive(equitySeries[0])) {
    const baseEq = equitySeries[0]
    totalNetReturn = equitySeries.at(-1) / baseEq - 1
    let peak = baseEq
    const barReturns = []
    for (let i = 0; i < equitySeries.length; i += 1) {
      const eq = equitySeries[i]
      if (!positive(eq)) continue
      peak = Math.max(peak, eq)
      if (peak > 0) maxDrawdown = Math.min(maxDrawdown, (eq - peak) / peak)
      if (i > 0 && positive(equitySeries[i - 1])) {
        barReturns.push(eq / equitySeries[i - 1] - 1)
      }
    }
    if (barReturns.length > 2) {
      const meanBar = barReturns.reduce((s, x) => s + x, 0) / barReturns.length
      const varBar =
        barReturns.reduce((s, x) => s + (x - meanBar) * (x - meanBar), 0) / Math.max(1, barReturns.length - 1)
      const annBars = positive(barsPerYear) ?? 252
      const annVol = Math.sqrt(Math.max(0, varBar) * annBars)
      sharpe = annVol > 1e-8 ? (meanBar * annBars) / annVol : 0
    }
  } else if (netReturns.length > 0) {
    let eq = 1
    let peak = 1
    for (const r of netReturns) {
      eq *= 1 + r
      peak = Math.max(peak, eq)
      maxDrawdown = Math.min(maxDrawdown, (eq - peak) / peak)
    }
  }

  const benchmarkReturn = positive(benchmarkStart) && positive(benchmarkEnd) ? benchmarkEnd / benchmarkStart - 1 : null
  const excessReturn = benchmarkReturn !== null ? totalNetReturn - benchmarkReturn : null

  return {
    closedCount,
    winCount: wins.length,
    lossCount: losses.length,
    winRate,
    avgWin,
    avgLossAbs,
    payoffRatio,
    profitFactor,
    expectancyBps,
    totalNetReturn,
    compoundedTradeReturn: compoundedFromTrades - 1,
    benchmarkReturn,
    excessReturn,
    maxDrawdown,
    sharpe,
  }
}

/**
 * Count candidate signal funnel stages on [startIndex, endIndex) to expose starvation vs over-trading.
 */
export function auditSignalGateFunnel({
  strategyId,
  rows = [],
  barsPerYear = null,
  tradingDaysPerYear = null,
  interval = null,
  feeRate = 0.001,
  startIndex = 0,
  endIndex = null,
} = {}) {
  const id = normalizeChartStrategyId(strategyId)
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
  const stopIdx = Math.min(rows.length, endIndex ?? rows.length)
  const funnel = {
    strategyId: id,
    evaluatedBars: 0,
    warmupSkipped: 0,
    bandPiercedOrSetup: 0,
    passedSignals: 0,
    signalRatePct: 0,
  }
  if (!annualBars || rows.length < 16 || id === 'off') return funnel

  const states = buildMarketStatePath(rows, annualBars)
  const formulas = buildFormulaPath(rows, { barsPerYear: annualBars, tradingDaysPerYear: annualBars, interval })
  const isIntraday = id === 'intraday-pin-sniper' || id === 'session-squeeze-breakout' || id === 'intraday-lp-hybrid'
  const macroPath = isIntraday ? null : buildMacroCostPath(rows)
  const microPath = isIntraday
    ? analyzeIntradayMicrostructure(rows, { interval, barsPerYear: annualBars, marketStates: states }).path
    : null
  const slotQuantiles =
    id === 'session-squeeze-breakout' && microPath
      ? buildCausalSlotImpliedVolQuantiles(rows, states, microPath, annualBars)
      : null

  for (let i = Math.max(0, startIndex); i < stopIdx; i += 1) {
    const st = states[i]
    const row = rows[i]
    const minWarmup = Math.max(12, st?.windowSpec?.cost ?? 12)
    if (i < minWarmup || !row || !st) {
      funnel.warmupSkipped += 1
      continue
    }
    funnel.evaluatedBars += 1
    if (positive(st.costLow) && positive(st.costHigh)) {
      if (row.low <= st.costLow || row.high >= st.costHigh) funnel.bandPiercedOrSetup += 1
    }

    let sig = null
    if (id === 'intraday-pin-sniper') {
      sig = detectIntradayPinSniperSignalAt({
        index: i,
        rows,
        states,
        microPath,
        barsPerYear: annualBars,
        feeRate,
      })
    } else if (id === 'session-squeeze-breakout') {
      sig = detectSqueezeBreakoutSignalAt({
        index: i,
        rows,
        states,
        formulaPath: formulas,
        microPath,
        slotImpliedVolQuantiles: slotQuantiles,
        barsPerYear: annualBars,
        feeRate,
      })
    } else if (id !== 'intraday-lp-hybrid' && id !== 'lp-carry-hybrid') {
      sig = detectStrategySignalAt({
        strategyId: id,
        index: i,
        rows,
        marketStates: states,
        formulaPath: formulas,
        macroPath,
        feeRate,
      })
    }
    if (sig) funnel.passedSignals += 1
  }
  funnel.signalRatePct = funnel.evaluatedBars > 0 ? (funnel.passedSignals / funnel.evaluatedBars) * 100 : 0
  return funnel
}

/**
 * Chronological In-Sample vs Out-of-Sample (Walk-Forward) evaluator for single-asset chart strategies.
 * Warmup before `splitIndex` uses strictly causal history `rows[0..splitIndex-1]`; OOS measures unseen `[splitIndex..N)`.
 */
export function evaluateWalkForwardStrategyAudit({
  strategyId,
  rows = [],
  barsPerYear = null,
  tradingDaysPerYear = null,
  interval = null,
  feeRate = 0.001,
  ledgerMode = 'cex-perp-mm',
  splitRatio = 0.5,
  includeFunnel = false,
} = {}) {
  const id = normalizeChartStrategyId(strategyId)
  const annualBars = resolveAnnualBars({ barsPerYear, tradingDaysPerYear })
  if (id === 'off' || !Array.isArray(rows) || rows.length < 30 || !annualBars) {
    return { status: 'insufficient-data', strategyId: id, splitIndex: 0, full: null, inSample: null, outOfSample: null }
  }

  const clampedRatio = Math.max(0.25, Math.min(0.8, Number(splitRatio) || 0.5))
  const splitIndex = Math.max(18, Math.min(rows.length - 10, Math.floor(rows.length * clampedRatio)))
  const splitDate = rows[splitIndex]?.date

  const fullRes = evaluateChartStrategy({
    strategyId: id,
    rows,
    barsPerYear: annualBars,
    tradingDaysPerYear: annualBars,
    interval,
    feeRate,
    ledgerMode,
  })
  const isRes = evaluateChartStrategy({
    strategyId: id,
    rows: rows.slice(0, splitIndex),
    barsPerYear: annualBars,
    tradingDaysPerYear: annualBars,
    interval,
    feeRate,
    ledgerMode,
  })

  const fullEq = fullRes.strategyPath.map((p) => p?.strategyEquity ?? 100)
  const isEq = isRes.strategyPath.map((p) => p?.strategyEquity ?? 100)
  const oosBaseEq = fullEq[splitIndex - 1] ?? 100
  const oosTrades = fullRes.trades.filter((t) => String(t.entryDate) >= String(splitDate))

  // Build clean OOS-only equity series starting flat at splitIndex (excludes carryover pre-split open PnL distortion)
  const oosSliceRes = evaluateChartStrategyWithWarmup({
    fullRes,
    oosTrades,
    splitIndex,
    oosBaseEq,
  })

  const full = summarizeTradeExpectancy({
    trades: fullRes.trades,
    equitySeries: fullEq,
    benchmarkStart: rows[0]?.close,
    benchmarkEnd: rows.at(-1)?.close,
    barsPerYear: annualBars,
  })
  const inSample = summarizeTradeExpectancy({
    trades: isRes.trades,
    equitySeries: isEq,
    benchmarkStart: rows[0]?.close,
    benchmarkEnd: rows[splitIndex - 1]?.close,
    barsPerYear: annualBars,
  })
  const outOfSample = summarizeTradeExpectancy({
    trades: oosTrades,
    equitySeries: oosSliceRes.equitySeries,
    benchmarkStart: rows[splitIndex]?.close,
    benchmarkEnd: rows.at(-1)?.close,
    barsPerYear: annualBars,
  })

  return {
    status: 'ready',
    strategyId: id,
    splitIndex,
    splitDate,
    totalBars: rows.length,
    full,
    inSample,
    outOfSample,
    ...(includeFunnel
      ? {
          gateFunnel: auditSignalGateFunnel({
            strategyId: id,
            rows,
            barsPerYear: annualBars,
            interval,
            feeRate,
          }),
        }
      : {}),
  }
}

function evaluateChartStrategyWithWarmup({ fullRes, oosTrades, splitIndex, oosBaseEq }) {
  const pathSlice = fullRes.strategyPath.slice(Math.max(0, splitIndex - 1))
  const rawEq = pathSlice.map((p) => p?.strategyEquity ?? oosBaseEq)
  // If no pre-split position spanned across splitIndex, full causal equity slice is exact OOS equity
  const spanningTrade = fullRes.trades.find(
    (t) =>
      String(t.entryDate) < String(fullRes.strategyPath[splitIndex]?.date) &&
      String(t.exitDate) >= String(fullRes.strategyPath[splitIndex]?.date),
  )
  if (!spanningTrade && rawEq.length >= 2) {
    return { equitySeries: rawEq }
  }
  // Otherwise compound strictly from OOS-initiated trades so pre-split positions cannot leak into OOS PnL
  const eq = [100]
  let cur = 100
  for (const t of oosTrades) {
    cur *= 1 + (Number.isFinite(t.netReturn) ? t.netReturn : 0)
    eq.push(cur)
  }
  return { equitySeries: eq.length >= 2 ? eq : [100, cur] }
}

/**
 * Chronological Walk-Forward audit for multi-asset portfolio rotation.
 */
export function evaluateWalkForwardRotationAudit({ universe = [], splitRatio = 0.5, ...rotationOptions } = {}) {
  const res = evaluatePortfolioRotation({ universe, ...rotationOptions })
  if (res.status !== 'ready' || res.equityCurve.length < 10) {
    return { status: res.status, full: null, inSample: null, outOfSample: null, result: res }
  }
  const curve = res.equityCurve
  const splitIdx = Math.max(5, Math.min(curve.length - 5, Math.floor(curve.length * splitRatio)))
  const splitDate = curve[splitIdx].date
  const barsPerYear = positive(rotationOptions.barsPerYear) ?? positive(universe[0]?.barsPerYear) ?? 252

  const isTrades = res.closedTrades ? res.closedTrades.filter((t) => String(t.exitDate) < String(splitDate)) : []
  const oosTrades = res.closedTrades ? res.closedTrades.filter((t) => String(t.entryDate) >= String(splitDate)) : []

  const mapPortfolioTrades = (list) =>
    list.map((t) => ({ netReturn: t.portfolioContribution, rawNetReturn: t.rawNetReturn }))

  return {
    status: 'ready',
    splitDate,
    full: summarizeTradeExpectancy({
      trades: mapPortfolioTrades(res.closedTrades ?? res.recentTrades ?? []),
      equitySeries: curve.map((c) => c.equity),
      benchmarkStart: curve[0]?.benchmarkEquity,
      benchmarkEnd: curve.at(-1)?.benchmarkEquity,
      barsPerYear,
    }),
    inSample: summarizeTradeExpectancy({
      trades: mapPortfolioTrades(isTrades),
      equitySeries: curve.slice(0, splitIdx).map((c) => c.equity),
      benchmarkStart: curve[0]?.benchmarkEquity,
      benchmarkEnd: curve[splitIdx - 1]?.benchmarkEquity,
      barsPerYear,
    }),
    outOfSample: summarizeTradeExpectancy({
      trades: mapPortfolioTrades(oosTrades),
      equitySeries: curve.slice(splitIdx - 1).map((c) => c.equity),
      benchmarkStart: curve[splitIdx - 1]?.benchmarkEquity,
      benchmarkEnd: curve.at(-1)?.benchmarkEquity,
      barsPerYear,
    }),
    result: res,
  }
}
