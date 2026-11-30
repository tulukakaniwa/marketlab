import { clampStopPrice, evaluateFeeBarrier } from './makerLadderExecution.js'

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function detectVolBreakout({
  index,
  row,
  rows,
  market,
  marketStates,
  formulaPoint,
  macro,
  sigmaBar,
  sigmaAnchor,
  bandHalf,
  bullRegime,
  bearRegime,
  feeRate,
}) {
  const prevRow = rows[index - 1]
  const prevMarket = marketStates[index - 1]
  if (
    !prevRow ||
    !prevMarket ||
    !positive(market.costHigh) ||
    !positive(market.costLow) ||
    !positive(prevMarket.costHigh) ||
    !positive(prevMarket.costLow)
  ) {
    return null
  }
  const anchorConvergence = Math.abs(Math.log(market.costAnchor / macro.anchor))
  if (anchorConvergence > Math.max(4.5 * sigmaBar, 2.5 * bandHalf)) return null

  const costWin = Math.max(8, market.windowSpec?.cost ?? 14)
  const widths = []
  for (let k = Math.max(1, index - costWin); k < index; k += 1) {
    const st = marketStates[k]
    if (st && st.costHigh > st.costLow && st.costLow > 0) widths.push(Math.log(st.costHigh / st.costLow))
  }
  const prevWidth = prevMarket.costLow > 0 ? Math.log(prevMarket.costHigh / prevMarket.costLow) : null
  const medWidth = median(widths)
  if (prevWidth !== null && medWidth !== null && prevWidth > medWidth * 1.25) return null

  const breakoutLookback = Math.min(14, Math.max(5, costWin - 2))
  let priorMaxClose = -Infinity
  let priorMinClose = Infinity
  for (let k = Math.max(0, index - breakoutLookback); k < index; k += 1) {
    const c = positive(rows[k]?.close)
    if (c) {
      priorMaxClose = Math.max(priorMaxClose, c)
      priorMinClose = Math.min(priorMinClose, c)
    }
  }

  const hasRange = positive(row.low) && positive(row.high) && row.high > row.low && positive(row.open)
  const logSpan = hasRange ? Math.log(row.high / row.low) : 0
  const maxAllowedRisk = Math.min(Math.max(2.8 * sigmaBar, 0.02), 0.12)
  const horizonSessions = Math.max(12, Math.ceil(costWin * 1.8))
  const slopeFloor = Number.isFinite(sigmaAnchor) && sigmaAnchor > 0 ? 0.22 * sigmaAnchor : 0

  // Upward squeeze breakout
  if (
    bullRegime &&
    macro.slope > slopeFloor &&
    row.close > macro.anchor &&
    row.close > priorMaxClose &&
    prevRow.close <= prevMarket.costHigh &&
    row.close > market.costHigh &&
    row.close > row.open &&
    (logSpan === 0 || Math.log(row.close / row.low) >= 0.55 * logSpan) &&
    market.costSlopeRecent >= 0 &&
    market.momentumSlow > 0 &&
    Math.log(row.close / market.costHigh) <= 2.2 * sigmaBar
  ) {
    const rawStop = Math.min(row.low, market.costAnchor) * Math.exp(-0.35 * sigmaBar)
    if (rawStop < row.close * Math.exp(-0.5 * sigmaBar) && Math.log(row.close / rawStop) <= maxAllowedRisk * 1.25) {
      const stopPrice = clampStopPrice({
        side: 'buy',
        entryPrice: row.close,
        candidateStop: rawStop,
        maxRiskDistance: maxAllowedRisk,
      })
      const risk = row.close - stopPrice
      const displayTarget = positive(formulaPoint?.deltaUpper)
        ? Math.max(formulaPoint.deltaUpper, row.close + 2.0 * risk)
        : row.close + 2.5 * risk
      const barrier = evaluateFeeBarrier({
        expectedEntryPrice: row.close,
        targetPrice: displayTarget,
        stopPrice,
        side: 'buy',
        roundtripFeeRate: feeRate,
      })
      if (risk > 0 && barrier.passed) {
        return {
          leg: 'vol-breakout',
          legLabel: '压缩突破',
          side: 'buy',
          signalIndex: index,
          signalDate: row.date,
          signalClose: row.close,
          stopPrice,
          maxRiskDistance: maxAllowedRisk,
          ratchetTrigger: row.close + 2.5 * risk,
          ratchetLockFraction: 0.15,
          targetPrice: null,
          displayTarget,
          trailMode: 'uncapped-cost-low-close',
          horizonSessions,
          atr: sigmaBar,
          sigmaYzBar: positive(market.yangZhangSigmaBar) ?? sigmaBar,
        }
      }
    }
  }

  // Downward squeeze breakdown (exact reciprocal mirror symmetry)
  if (
    bearRegime &&
    macro.slope < -slopeFloor &&
    row.close < macro.anchor &&
    row.close < priorMinClose &&
    prevRow.close >= prevMarket.costLow &&
    row.close < market.costLow &&
    row.close < row.open &&
    (logSpan === 0 || Math.log(row.high / row.close) >= 0.55 * logSpan) &&
    market.costSlopeRecent <= 0 &&
    market.momentumSlow < 0 &&
    Math.log(market.costLow / row.close) <= 2.2 * sigmaBar
  ) {
    const rawStop = Math.max(row.high, market.costAnchor) * Math.exp(0.35 * sigmaBar)
    if (rawStop > row.close * Math.exp(0.5 * sigmaBar) && Math.log(rawStop / row.close) <= maxAllowedRisk * 1.25) {
      const stopPrice = clampStopPrice({
        side: 'sell',
        entryPrice: row.close,
        candidateStop: rawStop,
        maxRiskDistance: maxAllowedRisk,
      })
      const risk = stopPrice - row.close
      const floorTarget = Math.max(row.close * 0.01, row.close - 2.5 * risk)
      const displayTarget = positive(formulaPoint?.deltaLower)
        ? Math.min(formulaPoint.deltaLower, Math.max(row.close * 0.01, row.close - 2.0 * risk))
        : floorTarget
      const barrier = evaluateFeeBarrier({
        expectedEntryPrice: row.close,
        targetPrice: displayTarget,
        stopPrice,
        side: 'sell',
        roundtripFeeRate: feeRate,
      })
      if (risk > 0 && barrier.passed) {
        return {
          leg: 'vol-breakout',
          legLabel: '压缩破位',
          side: 'sell',
          signalIndex: index,
          signalDate: row.date,
          signalClose: row.close,
          stopPrice,
          maxRiskDistance: maxAllowedRisk,
          ratchetTrigger: Math.max(row.close * 0.01, row.close - 2.5 * risk),
          ratchetLockFraction: 0.15,
          targetPrice: null,
          displayTarget,
          trailMode: 'uncapped-cost-high-close',
          horizonSessions,
          atr: sigmaBar,
          sigmaYzBar: positive(market.yangZhangSigmaBar) ?? sigmaBar,
        }
      }
    }
  }

  return null
}
