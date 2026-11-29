import { solveTailAwareWoodburyPrecision } from '../formulas/tailWoodburyPrecision.js'
import { openTrendAtOpen, resolveMakerLadderEntry } from './makerLadderExecution.js'

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

export function buildMarketStressContext(returnMatrix, prepared, allDates) {
  const T = allDates.length
  const marketReturns = new Array(T).fill(null)
  const sigmaYzMarket = new Array(T).fill(null)

  for (let dIdx = 0; dIdx < T; dIdx += 1) {
    const date = allDates[dIdx]
    let rSum = 0
    let rCnt = 0
    let vSum = 0
    let vCnt = 0
    for (let i = 0; i < prepared.length; i += 1) {
      const ret = returnMatrix?.[i]?.returns?.[dIdx]
      if (Number.isFinite(ret)) {
        rSum += ret
        rCnt += 1
      }
      const asset = prepared[i]
      const barIdx = asset.indexByDate.get(date)
      if (barIdx !== undefined) {
        const st = asset.states?.[barIdx]
        const sig =
          positive(st?.yangZhangSigmaBar) ??
          (positive(st?.annualVol) && positive(asset.barsPerYear) ? st.annualVol / Math.sqrt(asset.barsPerYear) : null)
        if (sig) {
          vSum += sig
          vCnt += 1
        }
      }
    }
    if (rCnt > 0) marketReturns[dIdx] = rSum / rCnt
    if (vCnt > 0) sigmaYzMarket[dIdx] = vSum / vCnt
  }
  return { marketReturns, sigmaYzMarket }
}

export function estimateTailFactorModel({
  returnMatrix,
  marketContext,
  endIndex,
  lookback,
  minSamples,
  shrinkage = 0.1,
}) {
  return solveTailAwareWoodburyPrecision({
    returnsMatrix: returnMatrix,
    marketReturns: marketContext?.marketReturns ?? null,
    sigmaYzMarket: marketContext?.sigmaYzMarket ?? null,
    endIndex,
    lookback,
    minSamples,
    shrinkage,
  })
}

export function openPortfolioSlot({
  signal,
  row,
  barIdx,
  cash,
  totalEquity,
  riskBudget,
  slotWeightCap,
  feeRate,
  useMakerLadder,
  sigmaYzBar = 0,
}) {
  if (!signal || (signal.side !== 'buy' && signal.side !== 'sell')) return null
  const safeSide = signal.side

  const isLadderLeg =
    signal.leg === 'structural-repair' || signal.leg === 'overextension-fade' || signal.leg === 'intraday-pin-sniper'
  if (useMakerLadder && isLadderLeg) {
    const ladder = resolveMakerLadderEntry({ signal, row, index: barIdx, feeRate, riskBudget, sigmaYzBar })
    if (!ladder) return null
    const desiredWeight = Math.min(slotWeightCap, ladder.positionWeight)
    const investedCapital = Math.min(cash, totalEquity * desiredWeight)
    if (investedCapital <= 0.01 * totalEquity) return null
    const entryFeeRate = ladder.feeDrag * 0.5
    const exitFeeRate = ladder.feeDrag * 0.5
    return {
      ...ladder,
      side: safeSide,
      entryFeeRate,
      exitFeeRate,
      entryFeeAmount: investedCapital * entryFeeRate,
      investedCapital,
      portfolioEquityAtEntry: totalEquity,
      slotWeight: investedCapital / totalEquity,
      shares: (investedCapital * (1 - entryFeeRate)) / ladder.entryPrice,
    }
  }

  const opened = openTrendAtOpen(signal, row, barIdx, feeRate, {
    riskBudget,
    maxGapRatio: Math.max((signal.atr ?? 0.015) * 2.5, 0.045),
    sigmaYzBar,
  })
  if (!opened) return null
  if (positive(opened.targetPrice)) {
    const validRr =
      safeSide === 'buy'
        ? opened.entryPrice < opened.targetPrice &&
          (opened.targetPrice - opened.entryPrice) / (opened.entryPrice - opened.stopPrice) >= 1.35
        : opened.entryPrice > opened.targetPrice &&
          (opened.entryPrice - opened.targetPrice) / (opened.stopPrice - opened.entryPrice) >= 1.35
    if (!validRr) return null
  }
  const desiredWeight = Math.min(slotWeightCap, opened.positionWeight)
  const investedCapital = Math.min(cash, totalEquity * desiredWeight)
  if (investedCapital <= 0.01 * totalEquity) return null
  const entryFeeRate = opened.feeDrag * 0.5
  const exitFeeRate = opened.feeDrag * 0.5
  return {
    ...opened,
    side: safeSide,
    entryFeeRate,
    exitFeeRate,
    entryFeeAmount: investedCapital * entryFeeRate,
    investedCapital,
    portfolioEquityAtEntry: totalEquity,
    slotWeight: investedCapital / totalEquity,
    shares: (investedCapital * (1 - entryFeeRate)) / opened.entryPrice,
  }
}

export function computeSlotEquityValue(pos, markPrice) {
  if (!pos || !(markPrice > 0)) return 0
  if (pos.side === 'sell') {
    const entryFee = Number(pos.entryFeeAmount) || 0
    return Math.max(0, pos.investedCapital - entryFee + pos.shares * (pos.entryPrice - markPrice))
  }
  return pos.shares * markPrice
}

export function settlePortfolioSlotExit(pos, exit) {
  if (pos.side === 'sell') {
    const entryFee = Number(pos.entryFeeAmount) || 0
    const grossPnl = pos.shares * (pos.entryPrice - exit.exitPrice)
    const exitFee = pos.shares * exit.exitPrice * pos.exitFeeRate
    const netPnl = grossPnl - entryFee - exitFee
    const exitProceeds = Math.max(0, pos.investedCapital + netPnl)
    return { exitProceeds, netPnl }
  }
  const exitProceeds = pos.shares * exit.exitPrice * (1 - pos.exitFeeRate)
  const netPnl = exitProceeds - pos.investedCapital
  return { exitProceeds, netPnl }
}
