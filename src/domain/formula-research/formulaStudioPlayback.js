import {
  computeExactConvexityBleed,
  concentratedLpCurvature,
  concentratedLpValue,
} from '../formulas/exactConvexityBleed.js'
import { getExponentialDeltaBands } from '../formulas/exponentialDeltaBands.js'
import { computeFiniteHorizonCore } from '../formulas/recoveryHorizonAudit.js'
import { analyzeIntradayMicrostructure, resolveIntradaySlotSpec } from '../market-data/intradayMicrostructure.js'
import { buildInvariantMarketStatePath } from '../market-data/invariantMarketState.js'
import { resolveAnnualBarsBasis, resolveBarsPerYear } from '../market-data/tdpy.js'
import { evaluateDualLedgerCarry } from '../strategy-planning/dualPhysicalLedger.js'
import { evaluateIntradayLpState } from '../strategy-planning/intradayLpHybridEngine.js'
import { buildCausalSlotImpliedVolQuantiles } from '../strategy-planning/intradayStrategySignals.js'
import {
  buildCausalLadderSnapshot,
  createOnlineOrthogonalMrTracker,
  resolveCausalFiniteHorizon,
  resolveFundingCrowding,
  resolvePerBarFunding,
  stepOnlineOrthogonalMr,
} from './formulaStudioPlaybackHelpers.js'

const BARS_TO_INTERVAL = Object.freeze({
  525600: '1m',
  105120: '5m',
  35040: '15m',
  8760: '1h',
  2190: '4h',
  365: '1d',
  252: '1d',
  242: '1d',
})
const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)

export function resolveStudioAnnualBarsAndInterval({ rows, interval, barsPerYear, tradingDaysPerYear, sample } = {}) {
  const basis = resolveAnnualBarsBasis({ barsPerYear, tradingDaysPerYear })
  let resolvedInterval = interval ? resolveIntradaySlotSpec([], { interval }).interval : null
  if (!resolvedInterval && basis.barsPerYear && BARS_TO_INTERVAL[basis.barsPerYear]) {
    resolvedInterval = BARS_TO_INTERVAL[basis.barsPerYear]
  }
  if (!resolvedInterval && Array.isArray(rows) && rows.length >= 2) {
    resolvedInterval = resolveIntradaySlotSpec(rows.slice(0, Math.min(rows.length, 6))).interval
  }
  resolvedInterval = resolvedInterval ?? '1d'
  const annualBars =
    basis.barsPerYear ??
    resolveBarsPerYear({ sample: sample ?? { market: '加密' }, interval: resolvedInterval, tradingDaysPerYear })
      .barsPerYear ??
    resolveBarsPerYear({ sample: { market: '加密' }, interval: resolvedInterval }).barsPerYear
  return { annualBars, interval: resolvedInterval }
}

/**
 * Strictly prefix-causal v2 bar-by-bar Formula Studio playback builder.
 * Every playbackFrames[t] depends ONLY on rows[0..t], never on rows.length or cursor.
 */
export function buildFormulaStudioPlayback({
  rows,
  tradingDaysPerYear = null,
  barsPerYear = null,
  interval = null,
  sample = null,
  targetQuantile = 0.68,
  feeRate = 0.001,
  slippageRate = 0.0002,
  arbFriction = 0,
  rebalanceCost = 0,
  fundingRate = null,
  perpTwap = null,
  spotTwap = null,
  ledgerMode = 'cex-perp-mm',
  sideMode = 'auto',
} = {}) {
  const { annualBars, interval: resolvedInterval } = resolveStudioAnnualBarsAndInterval({
    rows,
    interval,
    barsPerYear,
    tradingDaysPerYear,
    sample,
  })
  if (!Array.isArray(rows) || rows.length < 5 || !pos(annualBars)) {
    return { status: 'insufficient', annualBars, interval: resolvedInterval, frames: [] }
  }

  const resolvedLedgerMode = ledgerMode === 'onchain-v3-hedged' ? 'onchain-v3-hedged' : 'cex-perp-mm'
  const safeQ = Math.min(1 - 1e-6, Math.max(1e-4, Number.isFinite(targetQuantile) ? targetQuantile : 0.68))
  const safeFee = Number.isFinite(feeRate) && feeRate >= 0 ? feeRate : 0.001
  const safeSlip = Number.isFinite(slippageRate) && slippageRate >= 0 ? slippageRate : 0.0002
  const safeArb = Number.isFinite(arbFriction) && arbFriction >= 0 ? arbFriction : 0
  const safeRebal = Number.isFinite(rebalanceCost) && rebalanceCost >= 0 ? rebalanceCost : 0
  const fundingPerBar = resolvePerBarFunding({ fundingRate, perpTwap, spotTwap, annualBars })
  const fundingCrowding = resolveFundingCrowding({ fundingRate, perpTwap, spotTwap })

  const marketStates = buildInvariantMarketStatePath(rows, annualBars)
  const microPath = analyzeIntradayMicrostructure(rows, {
    interval: resolvedInterval,
    barsPerYear: annualBars,
    sample,
    marketStates,
  }).path
  const slotQuantiles = buildCausalSlotImpliedVolQuantiles(rows, marketStates, microPath, annualBars)

  const mrTracker = createOnlineOrthogonalMrTracker()
  const frames = new Array(rows.length)

  for (let t = 0; t < rows.length; t += 1) {
    const row = rows[t]
    const market = marketStates[t]
    const micro = microPath[t]
    const close = pos(row?.close) ?? 1
    const prevClose = t > 0 ? pos(rows[t - 1]?.close) : null
    const anchorPrice = pos(market?.costAnchor) ?? pos(micro?.utc24hVwap) ?? pos(micro?.macroAnchor) ?? close

    const yzAnnualVol =
      pos(market?.yangZhangAnnualVol) ?? pos(market?.annualVol) ?? pos(micro?.deseasonalizedVolatility) ?? 0.35
    const yzSigmaBar = pos(market?.yangZhangSigmaBar) ?? yzAnnualVol / Math.sqrt(annualBars)
    const nEff = pos(market?.nEff) ?? 1
    const orthogonalMr = stepOnlineOrthogonalMr(mrTracker, close, anchorPrice)
    const fallbackHl = Math.max(4, market?.windowSpec?.cost ?? 8)
    const effectiveHl = orthogonalMr.valid && pos(orthogonalMr.halfLifeBars) ? orthogonalMr.halfLifeBars : fallbackHl

    const side = sideMode === 'buy' || sideMode === 'sell' ? sideMode : close <= anchorPrice ? 'buy' : 'sell'
    const finiteHorizon = resolveCausalFiniteHorizon({
      close,
      anchorPrice,
      recoveryFraction: safeQ,
      halfLifeBars: effectiveHl,
      annualVol: yzAnnualVol,
      annualBars,
      costDistance: Number.isFinite(market?.costDistance) ? market.costDistance : 0,
      side,
    })

    const comparison = {
      q68Bars: computeFiniteHorizonCore({ halfLifeBars: effectiveHl, recoveryFraction: 0.68 }).horizonBars ?? null,
      q95Bars: computeFiniteHorizonCore({ halfLifeBars: effectiveHl, recoveryFraction: 0.95 }).horizonBars ?? null,
      q99Bars: computeFiniteHorizonCore({ halfLifeBars: effectiveHl, recoveryFraction: 0.99 }).horizonBars ?? null,
      q9999Bars: computeFiniteHorizonCore({ halfLifeBars: effectiveHl, recoveryFraction: 0.9999 }).horizonBars ?? null,
    }

    const logJump = prevClose ? Math.abs(Math.log(close / prevClose)) : 0
    const sigmaJumpBar = Math.max(0, logJump - 2 * yzSigmaBar)
    const deltaBand = getExponentialDeltaBands({
      entryPrice: anchorPrice,
      horizonBars: finiteHorizon.horizonBars,
      iv: yzAnnualVol,
      deltaSlope: 0.5,
      barsPerYear: annualBars,
      feeRate: safeArb,
      sigmaJumpBar,
    })
    const activeBand = side === 'sell' ? deltaBand?.short : deltaBand?.long
    const bandCost = deltaBand?.long?.cost ?? null
    const valueAtMark = deltaBand ? concentratedLpValue(close, bandCost, deltaBand.longRatio) : null
    const curvatureAtMark = deltaBand ? concentratedLpCurvature(close, bandCost, deltaBand.longRatio) : null
    const rawBleedPerBar = Number.isFinite(curvatureAtMark)
      ? 0.5 * Math.abs(curvatureAtMark) * close * close * yzSigmaBar * yzSigmaBar
      : null
    const exactBleed = deltaBand
      ? computeExactConvexityBleed({
          price: close,
          nextPrice: null,
          sigmaDiffBar: yzSigmaBar,
          sigmaJumpBar,
          feeRate: safeArb + safeRebal * 0.5,
          C: bandCost,
          r: deltaBand.longRatio,
        })
      : null
    const rawBleedRatePerBar = Number.isFinite(rawBleedPerBar) ? rawBleedPerBar / close : null
    const effectiveBleedQuote = exactBleed?.totalBleed ?? rawBleedPerBar
    const effectiveBleedRatePerBar = Number.isFinite(effectiveBleedQuote) ? effectiveBleedQuote / close : null
    const hysteresisBuffer = yzSigmaBar > 0 ? (safeArb + safeRebal) / yzSigmaBar : 0

    const ladder = buildCausalLadderSnapshot({
      close,
      side,
      anchorPrice,
      deltaBand,
      targetPrice: finiteHorizon.targetPrice,
      annualVol: yzAnnualVol,
      sigmaYzBar: yzSigmaBar,
      annualBars,
      kappaP: Math.max(0, orthogonalMr.kappaPAdj ?? 0),
      muA: orthogonalMr.muA ?? 0,
      feeRate: safeFee,
      slippageRate: safeSlip,
      fundingCrowding,
    })

    const ledger = evaluateDualLedgerCarry({
      ledgerMode: resolvedLedgerMode,
      markPrice: close,
      deltaLow: deltaBand?.long?.low,
      deltaHigh: deltaBand?.long?.high,
      bar: row,
      barRange: Math.max(0, (row?.high ?? close) - (row?.low ?? close)),
      atrWick: micro?.deseasonalizedAtr ?? market?.atr,
      barVol: yzSigmaBar,
      annualVol: yzAnnualVol,
      barsPerYear: annualBars,
      sigmaDiffBar: yzSigmaBar,
      sigmaJumpBar,
      feeRate: safeFee,
      slippageRate: safeSlip,
      fundingRate: fundingCrowding,
      fundingCarryPerBar: fundingPerBar,
      slotVolumeRatio: micro?.slotVolumeRatio ?? 1,
    })

    const lpState = evaluateIntradayLpState({
      ledgerMode: resolvedLedgerMode,
      markPrice: close,
      utc24hVwap: micro?.utc24hVwap,
      funding8hVwap: micro?.funding8hVwap,
      deltaLow: deltaBand?.long?.low,
      deltaHigh: deltaBand?.long?.high,
      costLow: market?.costLow,
      costHigh: market?.costHigh,
      fundingCarryPerBar: fundingPerBar,
      fundingRate: fundingCrowding,
      curvatureBleedPerBar: effectiveBleedRatePerBar,
      bar: row,
      atrWick: micro?.deseasonalizedAtr ?? market?.atr,
      barVol: yzSigmaBar,
      annualVol: yzAnnualVol,
      barsPerYear: annualBars,
      slotVolumeRatio: micro?.slotVolumeRatio ?? 1,
      barRange: Math.max(0, (row?.high ?? close) - (row?.low ?? close)),
      feeRate: safeFee,
      slippageRate: safeSlip,
      arbFriction: safeArb,
      rebalanceCost: safeRebal,
    })

    frames[t] = {
      index: t,
      date: row?.date ?? null,
      markPrice: close,
      open: pos(row?.open) ?? close,
      high: pos(row?.high) ?? close,
      low: pos(row?.low) ?? close,
      volume: Number.isFinite(Number(row?.volume)) ? Math.max(0, Number(row.volume)) : 0,
      side,
      anchorPrice,
      nEff,
      costLow: market?.costLow ?? null,
      costHigh: market?.costHigh ?? null,
      macroAnchor: micro?.macroAnchor ?? null,
      macroTrend: micro?.macroTrend ?? 'neutral',
      utc24hVwap: micro?.utc24hVwap ?? null,
      funding8hVwap: micro?.funding8hVwap ?? null,
      sessionId: micro?.sessionId ?? 'unknown',
      displaySessionLabel: micro?.displaySessionLabel ?? micro?.sessionLabel ?? '未知时段',
      slotVolumeRatio: micro?.slotVolumeRatio ?? 1,
      slotImpliedVolQuantile: slotQuantiles[t] ?? null,
      annualVol: yzAnnualVol,
      yangZhangAnnualVol: yzAnnualVol,
      yangZhangSigmaBar: yzSigmaBar,
      orthogonalMr,
      kappaP: orthogonalMr.kappaP,
      kappaPAdj: orthogonalMr.kappaPAdj,
      kappaA: orthogonalMr.kappaA,
      muP: orthogonalMr.muP,
      muA: orthogonalMr.muA,
      rhoPAdj: orthogonalMr.rhoPAdj,
      anchorCollapseDetected: orthogonalMr.anchorCollapseDetected,
      mrRegime: orthogonalMr.regime,
      mrGatePassed: orthogonalMr.valid,
      arCoefficient: orthogonalMr.rhoPAdj,
      isMonotonicDecay: orthogonalMr.valid,
      decayMode: orthogonalMr.regime,
      halfLifeBars: effectiveHl,
      rawHalfLifeBars: orthogonalMr.halfLifeBars,
      targetQuantile: safeQ,
      horizonBars: finiteHorizon.horizonBars,
      horizonRaw: finiteHorizon.horizonRaw,
      zScore: finiteHorizon.zScore,
      finiteRecoveryHorizon: finiteHorizon,
      horizonComparison: comparison,
      bandLower: activeBand?.low ?? deltaBand?.long?.low ?? null,
      bandCost: activeBand?.cost ?? deltaBand?.long?.cost ?? null,
      bandUpper: activeBand?.high ?? deltaBand?.long?.high ?? null,
      deltaBand,
      valueAtMark,
      wave: deltaBand?.omega ?? null,
      omega: deltaBand?.omega ?? null,
      curvature: curvatureAtMark,
      bleedPerBar: rawBleedPerBar,
      effectiveBleedPerBar: effectiveBleedQuote,
      bleedRatePerBar: rawBleedRatePerBar,
      effectiveBleedRatePerBar,
      exactBleed,
      hysteresisBuffer,
      ladder,
      ouPassage: ladder.ouPassage ?? null,
      ledgerMode: resolvedLedgerMode,
      ledger,
      feeCarryPerBar: ledger.spreadCapture ?? ledger.poolFeeCarry ?? 0,
      lpMode: lpState.mode,
      nextStrategyId: lpState.nextStrategyId,
      carryToBleedRatio: lpState.carryToBleedRatio,
      netCarryPerBar: ledger.netCarryPerBar,
      anchorsConverged: lpState.anchorsConverged,
    }
  }

  return { status: 'ready', annualBars, interval: resolvedInterval, frames }
}
