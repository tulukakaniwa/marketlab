import { resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { computeExactConvexityBleed } from '../formulas/exactConvexityBleed.js'
import { getExponentialDeltaBands } from '../formulas/exponentialDeltaBands.js'
import { solveOuBarrierPassage } from '../formulas/ouBarrierPassage.js'
import { optimizeConditionalLadderWeights } from '../strategy-planning/conditionalLadderOptimizer.js'
import { evaluateDualLedgerCarry } from '../strategy-planning/dualPhysicalLedger.js'
import {
  clampStopPrice,
  deriveSqrtPriceLadderRungs,
  resolveCrowdingSkewedRungs,
} from '../strategy-planning/makerLadderRules.js'

const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)
const fin = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null)
const nonNeg = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null)

function resolveLiveCorridor({ markPrice, costAnchor, deltaLow, deltaHigh, chartStrategy }) {
  const strategySide = chartStrategy?.latestSignal?.side ?? chartStrategy?.diagnostics?.side
  const side =
    strategySide === 'sell' || strategySide === 'buy' ? strategySide : markPrice <= costAnchor ? 'buy' : 'sell'
  const isSell = side === 'sell'

  if (!isSell) {
    const candidateFloor = deltaLow && deltaLow < markPrice ? deltaLow : markPrice * 0.96
    const stopPrice = clampStopPrice({
      side: 'buy',
      entryPrice: markPrice,
      candidateStop: candidateFloor * 0.99,
      maxRiskDistance: 0.12,
      minStopBuffer: 0.002,
    })
    const minFloorAboveStop =
      stopPrice * 1.005 < markPrice * 0.996 ? stopPrice * 1.005 : stopPrice + (markPrice - stopPrice) * 0.05
    const effectiveFloor = Math.min(markPrice * 0.999, Math.max(candidateFloor, minFloorAboveStop))
    const targetPrice = Math.max(costAnchor, deltaHigh ?? markPrice * 1.02, markPrice * 1.005)
    return { side, isSell, stopPrice, targetPrice, effectiveBound: effectiveFloor }
  }

  const candidateCeiling = deltaHigh && deltaHigh > markPrice ? deltaHigh : markPrice * 1.04
  const stopPrice = clampStopPrice({
    side: 'sell',
    entryPrice: markPrice,
    candidateStop: candidateCeiling * 1.01,
    maxRiskDistance: 0.12,
    minStopBuffer: 0.002,
  })
  const maxCeilBelowStop =
    stopPrice * 0.995 > markPrice * 1.004 ? stopPrice * 0.995 : stopPrice - (stopPrice - markPrice) * 0.05
  const effectiveCeiling = Math.max(markPrice * 1.001, Math.min(candidateCeiling, maxCeilBelowStop))
  const targetPrice = Math.min(costAnchor, deltaLow ?? markPrice * 0.98, markPrice * 0.995)
  return { side, isSell, stopPrice, targetPrice, effectiveBound: effectiveCeiling }
}

function buildFallbackRungs({
  side,
  isSell,
  markPrice,
  costAnchor,
  stopPrice,
  targetPrice,
  effectiveBound,
  kappaP,
  muA,
  annualVol,
  annualBars,
  fundingRate,
  feeRate,
  slippageRate,
}) {
  const baseRungs = isSell
    ? deriveSqrtPriceLadderRungs({ signalClose: markPrice, ceilingPrice: effectiveBound, side: 'sell' })
    : deriveSqrtPriceLadderRungs({ signalClose: markPrice, floorPrice: effectiveBound, side: 'buy' })
  if (!baseRungs.length) return []

  const canSkew = isSell ? stopPrice > baseRungs.at(-1).limitPrice : stopPrice < baseRungs.at(-1).limitPrice
  const skewed = canSkew
    ? resolveCrowdingSkewedRungs({ rungs: baseRungs, markPrice, stopPrice, side, fundingCrowding: fundingRate })
    : null
  const skewedRungs = skewed?.rungs ?? baseRungs

  const opt = optimizeConditionalLadderWeights({
    side,
    spotPrice: markPrice,
    rungs: skewedRungs,
    targetPrice,
    stopPrice,
    anchorPrice: costAnchor,
    kappaP,
    muA,
    sigmaAnnual: annualVol,
    barsPerYear: annualBars,
    fundingRate,
    feeRate,
    slippageRate,
  })

  return skewedRungs.map((rung, idx) => {
    const m = opt.rungMetrics[idx]
    return {
      ...rung,
      side,
      weight: m?.weight ?? 0,
      makerWeight: m?.weight ?? 0,
      fillProb: m?.fillProb ?? 0,
      fillBeforeTargetProb: m?.fillProb ?? 0,
      conditionalWinProb: m?.conditionalWinProb ?? 0,
      netMarginalExpectation: m?.netMarginalExpectation ?? 0,
      blocked: Boolean(m?.blocked),
    }
  })
}

/**
 * Pure domain snapshot builder for live workbench Formula PRDs (`useLabStore().formulaPrds`).
 * Computes real v2 fallbacks ONLY when [markPrice, costAnchor, annualVol, barsPerYear] are
 * strictly positive finite numbers, preserving genuine `missing-input` when unloaded or zero-vol.
 */
export function buildLiveWorkbenchPrdSnapshot({
  market = null,
  rows = null,
  graph = null,
  formulaPath = null,
  chartStrategy = null,
  researchGraph = null,
  intradayHudTelemetry = null,
  makerRungs = null,
  orderLadderDiagnostics = null,
  woodburyDiagnostics = null,
  effectiveInput = null,
  barsPerYear = null,
} = {}) {
  const latestFormula = Array.isArray(formulaPath) ? formulaPath.at(-1) : null
  const mr = latestFormula?.fieldStates?.formulaHorizonSessions?.context?.meanReversion ?? null
  const markPrice = pos(market?.markPrice)
  const costAnchor = pos(market?.costAnchor)
  const annualVol = pos(market?.yangZhangAnnualVol) ?? pos(market?.annualVol)
  const annualBars =
    pos(barsPerYear) ??
    pos(market?.barsPerYear) ??
    pos(market?.tradingDaysPerYear) ??
    resolveAnnualBars({
      barsPerYear: effectiveInput?.barsPerYear,
      tradingDaysPerYear: effectiveInput?.tradingDaysPerYear,
    })
  const latestRow = Array.isArray(rows) && rows.length ? rows.at(-1) : null

  const existingLedger = intradayHudTelemetry?.dualLedger ?? researchGraph?.dualLedger ?? null
  const existingRungs =
    Array.isArray(makerRungs) && makerRungs.length
      ? makerRungs
      : Array.isArray(graph?.plan?.primaryOrders) && graph.plan.primaryOrders.length
        ? graph.plan.primaryOrders
        : Array.isArray(chartStrategy?.latestSignal?.rungs) && chartStrategy.latestSignal.rungs.length
          ? chartStrategy.latestSignal.rungs
          : null

  if (!(markPrice && costAnchor && annualVol && annualBars)) {
    return {
      market,
      graph,
      formulaPath,
      orthogonalMr: mr,
      deltaLow: graph?.deltaBands?.long?.low ?? latestFormula?.deltaLower ?? null,
      deltaHigh: graph?.deltaBands?.long?.high ?? latestFormula?.deltaUpper ?? null,
      omega: graph?.deltaBands?.omega ?? latestFormula?.omega ?? null,
      chartStrategy,
      ledger: existingLedger,
      bleedPerBar: fin(intradayHudTelemetry?.curvatureBleedPerBar) ?? fin(latestFormula?.deltaExactBleedRate) ?? null,
      netCarryPerBar: fin(intradayHudTelemetry?.netCarryPerBar) ?? fin(existingLedger?.netCarryPerBar) ?? null,
      ladderRungs: existingRungs ?? undefined,
      orderLadderDiagnostics,
      woodburyDiagnostics,
      effectiveInput,
      barsPerYear: annualBars,
    }
  }

  const feeRate = nonNeg(effectiveInput?.replayFeeRate) ?? nonNeg(effectiveInput?.feeRate) ?? 0.001
  const slippageRate = nonNeg(effectiveInput?.slippageRate) ?? 0.0002
  const fundingRate = fin(effectiveInput?.fundingRate) ?? 0
  const deltaSlope = fin(effectiveInput?.deltaSlope) ?? 0.3

  const hl = pos(mr?.halfLifeBars) ?? pos(mr?.halfLifeSessions) ?? pos(market?.windowSpec?.cost) ?? 8
  const horizonBars =
    pos(latestFormula?.formulaHorizonSessions) ?? Math.max(1, Math.ceil(hl * Math.log2(1 / (1 - 0.68))))
  const fallbackBand = getExponentialDeltaBands({
    entryPrice: costAnchor,
    horizonBars,
    iv: annualVol,
    deltaSlope,
    barsPerYear: annualBars,
    feeRate,
    sigmaJumpBar: 0,
  })

  const deltaLow = pos(graph?.deltaBands?.long?.low) ?? pos(latestFormula?.deltaLower) ?? pos(fallbackBand?.long?.low)
  const deltaHigh =
    pos(graph?.deltaBands?.long?.high) ?? pos(latestFormula?.deltaUpper) ?? pos(fallbackBand?.long?.high)
  const omega = fin(graph?.deltaBands?.omega) ?? fin(latestFormula?.omega) ?? fin(fallbackBand?.omega)

  const sigmaBar = annualVol / Math.sqrt(annualBars)
  let computedBleedRate = null
  if (deltaLow && deltaHigh && deltaHigh > deltaLow) {
    const bandCost = Math.sqrt(deltaLow * deltaHigh)
    const bandRatio = Math.sqrt(deltaHigh / deltaLow)
    const exactCalc = computeExactConvexityBleed({
      price: markPrice,
      nextPrice: null,
      sigmaDiffBar: sigmaBar,
      sigmaJumpBar: 0,
      feeRate,
      C: bandCost,
      r: bandRatio,
    })
    if (exactCalc && exactCalc.totalBleed > 0) {
      computedBleedRate = exactCalc.totalBleed / markPrice
    } else if (pos(fallbackBand?.long?.exactBleed?.totalBleed)) {
      computedBleedRate = fallbackBand.long.exactBleed.totalBleed / costAnchor
    } else if (exactCalc && Number.isFinite(exactCalc.totalBleed)) {
      computedBleedRate = exactCalc.totalBleed / markPrice
    }
  }

  const bleedPerBar =
    fin(intradayHudTelemetry?.curvatureBleedPerBar) ?? fin(latestFormula?.deltaExactBleedRate) ?? fin(computedBleedRate)

  const ledgerMode = intradayHudTelemetry?.ledgerMode ?? existingLedger?.ledgerMode ?? 'cex-perp-mm'
  const ledger =
    existingLedger ??
    (deltaLow && deltaHigh && deltaHigh > deltaLow
      ? evaluateDualLedgerCarry({
          ledgerMode,
          markPrice,
          deltaLow,
          deltaHigh,
          bar: latestRow,
          barVol: sigmaBar,
          annualVol,
          barsPerYear: annualBars,
          feeRate,
          slippageRate,
          fundingRate,
          curvatureBleedPerBar: bleedPerBar,
        })
      : null)
  const netCarryPerBar = fin(intradayHudTelemetry?.netCarryPerBar) ?? fin(ledger?.netCarryPerBar) ?? null

  const corridor = resolveLiveCorridor({ markPrice, costAnchor, deltaLow, deltaHigh, chartStrategy })
  const kappaP = Math.max(0, fin(mr?.kappaPAdj) ?? 0)
  const muA = fin(mr?.muA) ?? 0

  let ouPassage = null
  if (fin(orderLadderDiagnostics?.markBarrierPassage?.uTargetProb) !== null) {
    ouPassage = orderLadderDiagnostics.markBarrierPassage
  } else if (fin(intradayHudTelemetry?.ouTargetProb) !== null) {
    ouPassage = {
      uTargetProb: fin(intradayHudTelemetry.ouTargetProb),
      expectedBars: fin(intradayHudTelemetry.ouExpectedBars),
    }
  } else {
    const solved = solveOuBarrierPassage({
      spotPrice: markPrice,
      anchorPrice: costAnchor,
      stopPrice: corridor.stopPrice,
      targetPrice: corridor.targetPrice,
      side: corridor.side,
      kappaP,
      muA,
      sigmaAnnual: annualVol,
      barsPerYear: annualBars,
      gridSize: 80,
    })
    if (solved?.valid) ouPassage = solved
  }

  const ladderRungs =
    existingRungs ??
    buildFallbackRungs({
      ...corridor,
      markPrice,
      costAnchor,
      kappaP,
      muA,
      annualVol,
      annualBars,
      fundingRate,
      feeRate,
      slippageRate,
    })

  return {
    market,
    graph,
    formulaPath,
    orthogonalMr: mr,
    deltaLow,
    deltaHigh,
    omega,
    chartStrategy,
    ledgerMode,
    ledger,
    bleedPerBar,
    netCarryPerBar,
    ouPassage,
    ladderRungs,
    orderLadderDiagnostics,
    woodburyDiagnostics,
    effectiveInput,
    barsPerYear: annualBars,
  }
}
