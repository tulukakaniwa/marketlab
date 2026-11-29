import { resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { computeWoodburyMarginalAdjustment, estimateCausalFactorModel } from '../formulas/lowRankPrecision.js'
import { buildFormulaPath } from '../formula-research/path/formulaPath.js'
import { buildMarketStatePath } from '../market-data/cost.js'
import { analyzeIntradayMicrostructure } from '../market-data/intradayMicrostructure.js'
import { normalizeInterval, resolveBarsPerYear } from '../market-data/tdpy.js'
import { buildMacroCostPath, detectStrategySignalAt } from './chartStrategySignals.js'
import {
  buildCausalSlotImpliedVolQuantiles,
  detectIntradayPinSniperSignalAt,
  detectSqueezeBreakoutSignalAt,
} from './intradayStrategySignals.js'
import { checkSpotExit, openTrendAtOpen, resolveMakerLadderEntry } from './makerLadderExecution.js'
import {
  CRYPTO_MAJOR_SYMBOLS,
  ROTATION_PRESETS,
  buildAlignedCausalReturnMatrix,
  buildWoodburyDiagnostics,
  emptyPortfolioResult,
  scoreRotationCandidate,
  summarizePortfolioRotation,
} from './portfolioRotationPresets.js'

export { CRYPTO_MAJOR_SYMBOLS, ROTATION_PRESETS, scoreRotationCandidate }

/**
 * Prefix-causal Cross-Asset Capital-Recycling Portfolio Rotation Engine.
 * Supports both daily equities/crypto and intraday (15m/1h/etc.) multi-symbol USDT rotation.
 *
 * Recycles idle cash across multiple instruments without lookahead:
 * - Signal observed at bar t close on asset k -> eligible to enter on asset k's next bar t+1.
 * - Ranks simultaneous candidates by `scoreRotationCandidate` = (E[Upside_k] - 2f) / H_bars,k.
 * - Sizes each slot via constant risk-budget sizing from makerLadderExecution.js.
 */
export function evaluatePortfolioRotation({
  universe = [],
  maxSlots = 5,
  riskBudgetPerSlot = 0.038,
  maxSlotWeight = 0.24,
  feeRate = 0.001,
  useMakerLadder = true,
  useWoodburyFactorRisk = true,
  woodburyLookback = 60,
  woodburyPenaltyScale = 0.5,
  woodburyMinHistory = 12,
} = {}) {
  const validAssets = (universe ?? []).filter(
    (item) =>
      item?.symbol && Array.isArray(item.rows) && item.rows.length >= 25 && positive(resolveAssetBarsPerYear(item)),
  )
  if (!validAssets.length) return emptyPortfolioResult()

  const slotCap = Math.max(1, Math.min(10, Math.floor(Number(maxSlots) || 5)))
  const slotWeightCap = Math.max(0.1, Math.min(1, Number(maxSlotWeight) || 0.24))
  const riskBudget = Math.max(0.01, Math.min(0.1, Number(riskBudgetPerSlot) || 0.038))
  const drag = Number.isFinite(feeRate) && feeRate >= 0 && feeRate < 0.05 ? Number(feeRate) : 0.001

  const prepared = validAssets.map((asset) => {
    const barsPerYear = resolveAssetBarsPerYear(asset)
    const interval = asset.interval ?? asset.timeframe ?? null
    const isIntraday = barsPerYear > 366 || (interval !== null && normalizeInterval(interval) !== '1d')
    const rows = asset.rows
    const states = buildMarketStatePath(rows, barsPerYear)
    const formulas = buildFormulaPath(rows, {
      barsPerYear,
      tradingDaysPerYear: positive(asset.tradingDaysPerYear) ?? barsPerYear,
      interval,
    })
    const macroPath = isIntraday ? null : buildMacroCostPath(rows)
    const microPath = isIntraday
      ? analyzeIntradayMicrostructure(rows, { sample: asset, interval, barsPerYear, marketStates: states }).path
      : null
    const slotQuantiles =
      isIntraday && microPath ? buildCausalSlotImpliedVolQuantiles(rows, states, microPath, barsPerYear) : null
    const indexByDate = new Map()
    rows.forEach((r, idx) => indexByDate.set(r.date, idx))
    return {
      symbol: asset.symbol,
      label: asset.label ?? asset.symbol,
      market: asset.market ?? '',
      barsPerYear,
      tdpy: barsPerYear,
      isIntraday,
      rows,
      states,
      formulas,
      macroPath,
      microPath,
      slotQuantiles,
      indexByDate,
      lastClose: rows[0].close,
      cooldownUntil: 0,
      pendingSignal: null,
    }
  })

  const dateSet = new Set()
  for (const asset of prepared) {
    for (const r of asset.rows) dateSet.add(r.date)
  }
  const allDates = [...dateSet].sort()
  if (allDates.length < 5) return emptyPortfolioResult()
  const returnMatrix = useWoodburyFactorRisk ? buildAlignedCausalReturnMatrix(prepared, allDates) : null

  let cash = 1.0
  let peakEquity = 1.0
  let maxDrawdown = 0
  let utilizationSum = 0
  let rerankedCount = 0
  const openPositions = new Map()
  const closedTrades = []
  const equityCurve = []
  const benchmarkStart = new Map(prepared.map((a) => [a.symbol, a.rows[0].close]))

  for (let dIdx = 0; dIdx < allDates.length; dIdx += 1) {
    const date = allDates[dIdx]

    // 1. Update mark close & process exits for assets trading on this bar
    for (const asset of prepared) {
      const barIdx = asset.indexByDate.get(date)
      if (barIdx === undefined) continue
      const row = asset.rows[barIdx]
      const market = asset.states[barIdx]
      asset.lastClose = row.close

      const pos = openPositions.get(asset.symbol)
      if (!pos) continue

      const exit = checkSpotExit(pos, row, market, barIdx)
      if (exit) {
        const exitProceeds = pos.shares * exit.exitPrice * (1 - pos.exitFeeRate)
        const netPnl = exitProceeds - pos.investedCapital
        cash += exitProceeds
        openPositions.delete(asset.symbol)
        asset.cooldownUntil = barIdx + 1
        closedTrades.push({
          symbol: asset.symbol,
          label: asset.label,
          leg: pos.leg,
          legLabel: pos.legLabel,
          entryDate: pos.entryDate,
          exitDate: date,
          entryPrice: pos.entryPrice,
          exitPrice: exit.exitPrice,
          slotWeight: pos.slotWeight,
          heldSessions: exit.heldSessions,
          reason: exit.reason,
          rawNetReturn: netPnl / pos.investedCapital,
          portfolioContribution: netPnl / pos.portfolioEquityAtEntry,
        })
      }
    }

    // 2. Rank & fill pending T-1 signals across assets trading on this bar
    if (openPositions.size < slotCap && cash > 0.02) {
      const candidates = []
      for (let assetIdx = 0; assetIdx < prepared.length; assetIdx += 1) {
        const asset = prepared[assetIdx]
        if (openPositions.has(asset.symbol) || !asset.pendingSignal) continue
        const barIdx = asset.indexByDate.get(date)
        if (barIdx === undefined) continue
        if (asset.pendingSignal.signalIndex === barIdx - 1) {
          candidates.push({
            asset,
            assetIdx,
            barIdx,
            signal: asset.pendingSignal,
            score: scoreRotationCandidate(asset.pendingSignal, drag),
          })
        } else if (asset.pendingSignal.signalIndex < barIdx - 1) {
          asset.pendingSignal = null
        }
      }

      const currentTotalEquity = computeTotalEquity(cash, openPositions, prepared)
      const factorModel =
        useWoodburyFactorRisk &&
        returnMatrix &&
        prepared.length >= 2 &&
        dIdx >= woodburyMinHistory &&
        candidates.length > 0 &&
        (openPositions.size > 0 || candidates.length > 1)
          ? estimateCausalFactorModel(returnMatrix, {
              endIndex: dIdx - 1,
              lookback: woodburyLookback,
              minSamples: Math.min(woodburyMinHistory, 8),
            })
          : null
      const activeWeights = prepared.map((asset) => {
        const pos = openPositions.get(asset.symbol)
        return pos && currentTotalEquity > 0 ? (pos.shares * asset.lastClose) / currentTotalEquity : 0
      })

      const remaining = [...candidates]
      while (remaining.length > 0 && openPositions.size < slotCap && cash > 0.02 * currentTotalEquity) {
        let baseTop = remaining[0]
        let winnerIdx = 0
        let winnerAdjusted = -Infinity
        for (let k = 0; k < remaining.length; k += 1) {
          const cand = remaining[k]
          if (cand.score > baseTop.score) baseTop = cand
          const adjScore = factorModel
            ? computeWoodburyMarginalAdjustment({
                candidateIndex: cand.assetIdx,
                activeWeights,
                baseScore: cand.score,
                factorModel,
                penaltyScale: woodburyPenaltyScale,
              }).adjustedScore
            : cand.score
          if (adjScore > winnerAdjusted) {
            winnerAdjusted = adjScore
            winnerIdx = k
          }
        }
        const [cand] = remaining.splice(winnerIdx, 1)
        if (cand !== baseTop) rerankedCount += 1
        cand.asset.pendingSignal = null
        const filled = openPortfolioSlot({
          signal: cand.signal,
          row: cand.asset.rows[cand.barIdx],
          barIdx: cand.barIdx,
          cash,
          totalEquity: currentTotalEquity,
          riskBudget,
          slotWeightCap,
          feeRate: drag,
          useMakerLadder,
        })
        if (filled) {
          cash -= filled.investedCapital
          openPositions.set(cand.asset.symbol, filled)
          if (currentTotalEquity > 0) activeWeights[cand.assetIdx] = filled.investedCapital / currentTotalEquity
        }
      }
      for (const unused of remaining) unused.asset.pendingSignal = null
    }

    // 3. Mark-to-market portfolio equity, utilization & equal-weight benchmark
    const investedValue = computeInvestedValue(openPositions, prepared)
    const totalEquity = cash + investedValue
    const utilization = totalEquity > 0 ? Math.min(1, investedValue / totalEquity) : 0
    utilizationSum += utilization
    peakEquity = Math.max(peakEquity, totalEquity)
    if (peakEquity > 0) {
      maxDrawdown = Math.min(maxDrawdown, (totalEquity - peakEquity) / peakEquity)
    }

    let benchSum = 0
    for (const asset of prepared) benchSum += asset.lastClose / benchmarkStart.get(asset.symbol)

    equityCurve.push({
      date,
      equity: totalEquity,
      benchmarkEquity: benchSum / prepared.length,
      utilization,
      activeSlots: openPositions.size,
    })

    // 4. Detect new T close signals on flat assets
    for (const asset of prepared) {
      if (openPositions.has(asset.symbol)) continue
      const barIdx = asset.indexByDate.get(date)
      if (barIdx === undefined || barIdx < asset.cooldownUntil) continue
      if (asset.isIntraday && asset.microPath) {
        asset.pendingSignal =
          detectSqueezeBreakoutSignalAt({
            index: barIdx,
            rows: asset.rows,
            states: asset.states,
            formulaPath: asset.formulas,
            microPath: asset.microPath,
            slotImpliedVolQuantiles: asset.slotQuantiles,
            barsPerYear: asset.barsPerYear,
            feeRate: drag,
          }) ??
          detectIntradayPinSniperSignalAt({
            index: barIdx,
            rows: asset.rows,
            states: asset.states,
            formulaPath: asset.formulas,
            microPath: asset.microPath,
            barsPerYear: asset.barsPerYear,
            feeRate: drag,
          })
      } else {
        asset.pendingSignal =
          detectStrategySignalAt({
            strategyId: 'vol-breakout',
            index: barIdx,
            rows: asset.rows,
            marketStates: asset.states,
            formulaPath: asset.formulas,
            macroPath: asset.macroPath,
            feeRate: drag,
          }) ??
          detectStrategySignalAt({
            strategyId: 'structural-repair',
            index: barIdx,
            rows: asset.rows,
            marketStates: asset.states,
            formulaPath: asset.formulas,
            macroPath: asset.macroPath,
            feeRate: drag,
          })
      }
    }
  }

  const finalFactorModel =
    useWoodburyFactorRisk && returnMatrix
      ? estimateCausalFactorModel(returnMatrix, {
          endIndex: allDates.length - 1,
          lookback: woodburyLookback,
          minSamples: Math.min(woodburyMinHistory, 8),
        })
      : null
  const woodburyDiagnostics = buildWoodburyDiagnostics({
    enabled: useWoodburyFactorRisk,
    factorModel: finalFactorModel,
    prepared,
    openPositions,
    totalEquity: computeTotalEquity(cash, openPositions, prepared),
    rerankedCount,
  })

  return summarizePortfolioRotation({
    prepared,
    closedTrades,
    openPositions,
    equityCurve,
    maxDrawdown,
    avgUtilization: equityCurve.length > 0 ? utilizationSum / equityCurve.length : 0,
    maxSlots: slotCap,
    feeRate: drag,
    woodburyDiagnostics,
  })
}

function resolveAssetBarsPerYear(asset) {
  if (!asset || typeof asset !== 'object') return null
  if (asset.barsPerYear !== undefined && asset.barsPerYear !== null) {
    return resolveAnnualBars({ barsPerYear: asset.barsPerYear, tradingDaysPerYear: asset.tradingDaysPerYear })
  }
  const interval = asset.interval ?? asset.timeframe
  if (interval !== undefined && interval !== null) {
    return resolveBarsPerYear({ sample: asset, interval, tradingDaysPerYear: asset.tradingDaysPerYear }).barsPerYear
  }
  return resolveAnnualBars({ tradingDaysPerYear: asset.tradingDaysPerYear })
}

function openPortfolioSlot({
  signal,
  row,
  barIdx,
  cash,
  totalEquity,
  riskBudget,
  slotWeightCap,
  feeRate,
  useMakerLadder,
}) {
  if (!signal || signal.side !== 'buy') return null

  const isLadderLeg = signal.leg === 'structural-repair' || signal.leg === 'intraday-pin-sniper'
  if (useMakerLadder && isLadderLeg) {
    const ladder = resolveMakerLadderEntry({ signal, row, index: barIdx, feeRate, riskBudget })
    if (!ladder) return null
    const desiredWeight = Math.min(slotWeightCap, ladder.positionWeight)
    const investedCapital = Math.min(cash, totalEquity * desiredWeight)
    if (investedCapital <= 0.01 * totalEquity) return null
    const entryFeeRate = ladder.feeDrag * 0.5
    const exitFeeRate = ladder.feeDrag * 0.5
    return {
      ...ladder,
      entryFeeRate,
      exitFeeRate,
      investedCapital,
      portfolioEquityAtEntry: totalEquity,
      slotWeight: investedCapital / totalEquity,
      shares: (investedCapital * (1 - entryFeeRate)) / ladder.entryPrice,
    }
  }

  const opened = openTrendAtOpen(signal, row, barIdx, feeRate, {
    riskBudget,
    maxGapRatio: Math.max((signal.atr ?? 0.015) * 2.5, 0.045),
  })
  if (!opened) return null
  if (
    positive(opened.targetPrice) &&
    (opened.entryPrice >= opened.targetPrice ||
      (opened.targetPrice - opened.entryPrice) / (opened.entryPrice - opened.stopPrice) < 1.35)
  ) {
    return null
  }
  const desiredWeight = Math.min(slotWeightCap, opened.positionWeight)
  const investedCapital = Math.min(cash, totalEquity * desiredWeight)
  if (investedCapital <= 0.01 * totalEquity) return null
  const entryFeeRate = opened.feeDrag * 0.5
  const exitFeeRate = opened.feeDrag * 0.5
  return {
    ...opened,
    entryFeeRate,
    exitFeeRate,
    investedCapital,
    portfolioEquityAtEntry: totalEquity,
    slotWeight: investedCapital / totalEquity,
    shares: (investedCapital * (1 - entryFeeRate)) / opened.entryPrice,
  }
}

function computeInvestedValue(openPositions, prepared) {
  let sum = 0
  for (const asset of prepared) {
    const pos = openPositions.get(asset.symbol)
    if (pos) sum += pos.shares * asset.lastClose
  }
  return sum
}

function computeTotalEquity(cash, openPositions, prepared) {
  return cash + computeInvestedValue(openPositions, prepared)
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}
