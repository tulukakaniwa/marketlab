import { getDeltaBands } from '../formulas/options.js'
import { decomposeAnchoredMeanReversion } from '../formulas/orthogonalMeanReversion.js'
import {
  detectIntradayPinSniperSignalAt,
  detectSqueezeBreakoutSignalAt,
  shouldExitPreSettlementDecay,
} from './intradayStrategySignals.js'
import { clampStopPrice, evaluateFeeBarrier } from './makerLadderExecution.js'

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

export function buildTransitionBreakoutSignal({
  index,
  rows,
  states,
  resolvedFormulas,
  microPath,
  slotQuantiles,
  annualBars,
  feeRate,
  deltaHigh,
  deltaLow = null,
}) {
  const full = detectSqueezeBreakoutSignalAt({
    index,
    rows,
    states,
    formulaPath: resolvedFormulas,
    microPath,
    slotImpliedVolQuantiles: slotQuantiles,
    barsPerYear: annualBars,
    feeRate,
  })
  if (full) return full
  const row = rows[index]
  const market = states[index]
  const micro = microPath?.[index]
  if (!row || !market) return null
  const atrPct = micro?.deseasonalizedAtrPct || market.atrPercent || 0.01
  const maxRiskDistance = Math.min(Math.max(2.5 * atrPct, 0.025), 0.12)
  const sigmaYzBar = positive(market.yangZhangSigmaBar) ?? 0
  const horizonSessions = Math.max(12, (market.windowSpec?.cost ?? 12) * 2)

  if (positive(market.costHigh) && positive(market.costLow) && row.close > market.costHigh) {
    const stopPrice = clampStopPrice({
      side: 'buy',
      entryPrice: row.close,
      candidateStop: market.costLow,
      maxRiskDistance,
    })
    const risk = stopPrice ? row.close - stopPrice : 0
    if (stopPrice && risk > 0) {
      const displayTarget = Math.max(deltaHigh ?? 0, row.close + 2.5 * risk)
      const barrier = evaluateFeeBarrier({
        expectedEntryPrice: row.close,
        targetPrice: displayTarget,
        stopPrice,
        side: 'buy',
        roundtripFeeRate: feeRate,
      })
      if (barrier.passed) {
        return {
          leg: 'session-squeeze-breakout',
          legLabel: '压缩突破',
          side: 'buy',
          signalIndex: index,
          signalDate: row.date,
          signalClose: row.close,
          costLow: market.costLow,
          stopPrice,
          targetPrice: null,
          displayTarget,
          trailMode: 'uncapped-cost-low-close',
          ratchetTrigger: row.close + 2.5 * risk,
          ratchetLockFraction: 0.15,
          horizonSessions,
          feeBarrier: barrier,
          roundtripFeeRate: feeRate,
          maxRiskDistance,
          sigmaYzBar,
        }
      }
    }
  }

  if (positive(market.costLow) && positive(market.costHigh) && row.close < market.costLow) {
    const stopPrice = clampStopPrice({
      side: 'sell',
      entryPrice: row.close,
      candidateStop: market.costHigh,
      maxRiskDistance,
    })
    const risk = stopPrice ? stopPrice - row.close : 0
    if (stopPrice && risk > 0) {
      const fallbackTarget = Math.max(row.close * 0.01, row.close - 2.5 * risk)
      const displayTarget = positive(deltaLow) ? Math.min(deltaLow, fallbackTarget) : fallbackTarget
      const barrier = evaluateFeeBarrier({
        expectedEntryPrice: row.close,
        targetPrice: displayTarget,
        stopPrice,
        side: 'sell',
        roundtripFeeRate: feeRate,
      })
      if (barrier.passed) {
        return {
          leg: 'session-squeeze-breakout',
          legLabel: '压缩破位',
          side: 'sell',
          signalIndex: index,
          signalDate: row.date,
          signalClose: row.close,
          costHigh: market.costHigh,
          stopPrice,
          targetPrice: null,
          displayTarget,
          trailMode: 'uncapped-cost-high-close',
          ratchetTrigger: Math.max(row.close * 0.01, row.close - 2.5 * risk),
          ratchetLockFraction: 0.15,
          horizonSessions,
          feeBarrier: barrier,
          roundtripFeeRate: feeRate,
          maxRiskDistance,
          sigmaYzBar,
        }
      }
    }
  }
  return null
}

export function resolveHybridDeltaCorridor({ row, market, micro, annualBars }) {
  const v24 = positive(micro?.utc24hVwap)
  const v8 = positive(micro?.funding8hVwap)
  const anchorMid = v24 && v8 ? Math.sqrt(v24 * v8) : (v24 ?? v8 ?? market?.costAnchor ?? row.close)
  const deseasonalizedVol = positive(micro?.deseasonalizedVolatility)
  const yangZhangVol = positive(market?.yangZhangAnnualVol) ?? positive(market?.annualVol)
  const iv =
    deseasonalizedVol && yangZhangVol
      ? Math.max(deseasonalizedVol, yangZhangVol)
      : (yangZhangVol ?? deseasonalizedVol ?? 0.4)
  const lpHorizon = Math.max(4, Math.min(12, (market?.windowSpec?.recent ?? 4) * 2))
  const bands = getDeltaBands({
    entryPrice: anchorMid,
    horizonBars: lpHorizon,
    iv,
    deltaSlope: 0.5,
    barsPerYear: annualBars,
  })
  return {
    iv,
    bands,
    deltaLow: bands?.long?.low ?? market?.costLow ?? row.close * 0.98,
    deltaHigh: bands?.long?.high ?? market?.costHigh ?? row.close * 1.02,
    expectedBarRange: positive(micro?.deseasonalizedAtr) ?? positive(market?.atr) ?? Math.max(0, row.high - row.low),
  }
}

export function dispatchFlatHybridSignal({
  lpState,
  index,
  rows,
  states,
  formulaPath,
  microPath,
  slotQuantiles,
  annualBars,
  feeRate,
  fundingRate = 0,
  deltaLow,
  deltaHigh,
  market,
  resonanceContext,
  ledgerMode = 'cex-perp-mm',
  hasExplicitCarry = false,
  fromLpBreach = false,
}) {
  if (lpState.mode === 'breakout-trend') {
    const squeezeSig = detectSqueezeBreakoutSignalAt({
      index,
      rows,
      states,
      formulaPath,
      microPath,
      slotImpliedVolQuantiles: slotQuantiles,
      barsPerYear: annualBars,
      feeRate,
    })
    if (squeezeSig) return { kind: 'breakout-trend', signalIndex: index, signal: squeezeSig }
    if (!fromLpBreach) return null
    const micro = microPath?.[index]
    if ((micro?.slotVolumeRatio ?? 0) < 1.5) return null
    const breakoutSig = buildTransitionBreakoutSignal({
      index,
      rows,
      states,
      resolvedFormulas: formulaPath,
      microPath,
      slotQuantiles,
      annualBars,
      feeRate,
      deltaHigh,
      deltaLow,
    })
    return breakoutSig ? { kind: 'breakout-trend', signalIndex: index, signal: breakoutSig } : null
  }
  if (lpState.mode === 'pin-sniper') {
    const pinSig = detectIntradayPinSniperSignalAt({
      index,
      rows,
      states,
      formulaPath,
      microPath,
      barsPerYear: annualBars,
      feeRate,
      fundingRate,
      resonanceContext,
    })
    return pinSig ? { kind: 'pin-sniper', signalIndex: index, signal: pinSig } : null
  }
  if (lpState.mode === 'lp-carry') {
    const row = rows[index]
    const micro = microPath?.[index]
    const maxSessions =
      ledgerMode === 'cex-perp-mm'
        ? Math.max(10, Math.min(18, (market?.windowSpec?.recent ?? 5) * 3))
        : Math.max(8, Math.min(14, (market?.windowSpec?.recent ?? 4) * 2))
    if (!hasExplicitCarry && ledgerMode === 'cex-perp-mm') {
      if (micro?.isWaterfall || micro?.isUnidirectionalBull) return null
      if (positive(market?.costLow) && positive(market?.costHigh) && market.costHigh > market.costLow && row) {
        const innerLow = market.costLow * Math.pow(market.costHigh / market.costLow, 0.2)
        const innerHigh = market.costHigh * Math.pow(market.costLow / market.costHigh, 0.2)
        if (!(row.close > innerLow && row.close < innerHigh)) return null
      }
      const mrStart = Math.max(0, index - 96)
      const priceSeries = []
      const anchorSeries = []
      for (let k = mrStart; k <= index; k += 1) {
        priceSeries.push(rows[k]?.close)
        anchorSeries.push(states[k]?.costAnchor)
      }
      const mr = decomposeAnchoredMeanReversion({ priceSeries, anchorSeries })
      if (mr.anchorCollapseDetected || !mr.valid || !(mr.rhoPAdj > 0.1 && mr.rhoPAdj < 0.9)) return null
      const expectedHorizonCarry = (lpState.netCarryPerBar ?? 0) * maxSessions
      if (expectedHorizonCarry < Math.max(0.0012, feeRate * 1.25)) return null
    }
    return {
      kind: 'lp-carry',
      ledgerMode,
      hasExplicitCarry,
      signalIndex: index,
      deltaLow,
      deltaHigh,
      maxSessions,
    }
  }
  return null
}

export function resolveHybridPreSettlementExit({ spotPos, index, row, prevRow, market, micro }) {
  if (spotPos.leg !== 'session-squeeze-breakout' || index <= spotPos.entryIndex) return null
  const minsToSettle = Number.isFinite(micro?.hoursToNextFundingSettlement)
    ? micro.hoursToNextFundingSettlement * 60
    : null
  const momentum = positive(prevRow?.close) ? (row.close - prevRow.close) / prevRow.close : 0
  if (
    !shouldExitPreSettlementDecay({
      side: spotPos.side ?? 'buy',
      entryPrice: spotPos.entryPrice,
      currentClose: row.close,
      costAnchor: market?.costAnchor,
      atr: market?.atr,
      atrPercent: micro?.deseasonalizedAtrPct ?? market?.atrPercent,
      costBandHalfWidth: micro?.costBandHalfWidth,
      minutesToSettlement: minsToSettle,
      momentum,
    })
  ) {
    return null
  }
  return {
    exitIndex: index,
    exitDate: row.date,
    exitPrice: row.close,
    reason: '结算前动量衰减平仓',
    heldSessions: index - spotPos.entryIndex + 1,
  }
}
