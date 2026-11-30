import { capitalEfficiency } from '../formulas/capitalEfficiency.js'
import { resolveAnnualBars } from '../formulas/deltaBandOperators.js'
import { computeExactConvexityBleed } from '../formulas/exactConvexityBleed.js'
import { uniswapV3Inventory } from '../formulas/lp.js'
import { computeQueuePenetrationFill } from './makerLadderRules.js'

const DEFAULT_FEE_RATE = 0.001
const MAKER_FEE_RATIO = 0.35
const TAKER_FEE_RATIO = 1.0

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Compute prefix-causal jump and diffusion parameters strictly from `prevRow` and `row`
 * (never reading future bars). Used by hybrid LP engines before calling `evaluateDualLedgerCarry`.
 */
export function computeCausalJumpParams({
  row,
  prevRow = null,
  sigmaDiffBar = null,
  annualVol = null,
  jumpAnnualVol = null,
  barsPerYear = null,
} = {}) {
  const close = positive(row?.close)
  const prevClose = positive(prevRow?.close)
  const high = positive(row?.high)
  const low = positive(row?.low)
  const absLogRet = close && prevClose ? Math.abs(Math.log(close / prevClose)) : 0
  const logRange = high && low && high > low ? Math.log(high / low) : 0
  const annualBars = resolveAnnualBars({ barsPerYear })
  const resolvedSigmaDiff =
    positive(sigmaDiffBar) ?? (positive(annualVol) && annualBars ? annualVol / Math.sqrt(annualBars) : 0)
  const thresholdVol = positive(jumpAnnualVol) ?? positive(annualVol)
  const jumpThreshold =
    thresholdVol && annualBars ? thresholdVol / Math.sqrt(annualBars * 2 * Math.PI) : resolvedSigmaDiff
  const sigmaJumpBar = Math.max(0, Math.max(absLogRet, 0.5 * logRange) - 2 * jumpThreshold)
  return {
    nextPrice: prevClose,
    sigmaDiffBar: resolvedSigmaDiff,
    sigmaJumpBar,
  }
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function resolveFundingCashflow({ fundingCashflow, fundingCarryPerBar, fundingRate, barsPerYear, positionSide }) {
  if (Number.isFinite(fundingCashflow)) return Number(fundingCashflow)
  if (Number.isFinite(fundingCarryPerBar)) return Number(fundingCarryPerBar)
  const rate = Number.isFinite(fundingRate) ? Number(fundingRate) : 0
  if (rate === 0) return 0
  const annualBars = resolveAnnualBars({ barsPerYear })
  const barHours = annualBars ? 8760 / annualBars : 0.25
  const base8h = rate * (barHours / 8)
  // Neutral delta-hedged carry (long spot / short perp) earns +funding when fundingRate > 0;
  // directional long pays +funding, directional short earns +funding.
  if (positionSide === 'long') return -base8h
  return base8h
}

/**
 * R5.1 Strict Dual Physical Ledgers:
 * - 'cex-perp-mm' (default for CEX pairs): genuine two-sided passive Maker spread capture
 *   weighted by penetration-depth queue fill, minus Maker fee drag & adverse selection cost,
 *   plus Binance 8h perpetual funding cashflow. Zero fictional Uniswap pool fees!
 * - 'onchain-v3-hedged': concentrated LP fee carry minus exact Bregman jump+diffusion convexity bleed
 *   (computeExactConvexityBleed) and explicit CEX Taker hedge fee, slippage & gas friction.
 */
export function evaluateDualLedgerCarry({
  ledgerMode = 'cex-perp-mm',
  markPrice,
  deltaLow,
  deltaHigh,
  bar = null,
  barRange = null,
  atrWick = null,
  barVol = null,
  annualVol = null,
  barsPerYear = null,
  sigmaDiffBar = null,
  sigmaJumpBar = 0,
  nextPrice = null,
  feeRate = DEFAULT_FEE_RATE,
  makerFeeRate = null,
  takerFeeRate = null,
  slippageRate = 0.0002,
  gasFriction = 0.0005,
  fundingRate = 0,
  fundingCarryPerBar = null,
  fundingCashflow = null,
  slotVolumeRatio = 1,
  liquidity = 1,
  poolFeeTier = 0.0005,
  feeCarryPerBar = null,
  curvatureBleedPerBar = null,
  positionSide = 'neutral',
} = {}) {
  const mode = ledgerMode === 'onchain-v3-hedged' ? 'onchain-v3-hedged' : 'cex-perp-mm'
  const mark = positive(markPrice)
  const low = positive(deltaLow)
  const high = positive(deltaHigh)
  const resolvedFunding = resolveFundingCashflow({
    fundingCashflow,
    fundingCarryPerBar,
    fundingRate,
    barsPerYear,
    positionSide,
  })

  if (!mark || !low || !high || !(high > low)) {
    return mode === 'onchain-v3-hedged'
      ? {
          ledgerMode: mode,
          poolFeeCarry: 0,
          exactJumpBleed: 0,
          hedgeTakerCost: 0,
          gasFriction: 0,
          fundingCashflow: resolvedFunding,
          netCarryPerBar: resolvedFunding,
        }
      : {
          ledgerMode: mode,
          spreadCapture: 0,
          makerFeeDrag: 0,
          adverseSelectionCost: 0,
          fundingCashflow: resolvedFunding,
          netCarryPerBar: resolvedFunding,
        }
  }

  const bandCost = Math.sqrt(low * high)
  const bandRatio = Math.sqrt(high / low)
  const annualBars = resolveAnnualBars({ barsPerYear })
  const sigmaBar = positive(barVol) ?? (positive(annualVol) && annualBars ? annualVol / Math.sqrt(annualBars) : 0.005)
  const safeFee = Number.isFinite(feeRate) && feeRate >= 0 ? Number(feeRate) : DEFAULT_FEE_RATE
  const resolvedMakerFee =
    Number.isFinite(makerFeeRate) && makerFeeRate >= 0 ? Number(makerFeeRate) : safeFee * MAKER_FEE_RATIO
  const resolvedTakerFee =
    Number.isFinite(takerFeeRate) && takerFeeRate >= 0 ? Number(takerFeeRate) : safeFee * TAKER_FEE_RATIO
  const safeSlip = Number.isFinite(slippageRate) && slippageRate >= 0 ? Number(slippageRate) : 0
  const safeGas = Number.isFinite(gasFriction) && gasFriction >= 0 ? Number(gasFriction) : 0
  const volMult = clamp(Number(slotVolumeRatio) || 1, 0.5, 3)

  if (mode === 'cex-perp-mm') {
    const bandHalfWidth = (high - low) / (2 * bandCost)
    const halfSpread = clamp(
      Math.max(sigmaBar * 0.75, resolvedMakerFee * 2.8),
      resolvedMakerFee * 1.8,
      bandHalfWidth * 0.75,
    )
    const quoteCenter = positive(bar?.open) ?? mark
    const quoteBid = quoteCenter * (1 - halfSpread)
    const quoteAsk = quoteCenter * (1 + halfSpread)

    let bidFill
    let askFill
    if (bar && Number.isFinite(bar.low) && Number.isFinite(bar.high)) {
      bidFill = computeQueuePenetrationFill({ side: 'buy', limitPrice: quoteBid, bar, atrWick })
      askFill = computeQueuePenetrationFill({ side: 'sell', limitPrice: quoteAsk, bar, atrWick })
    } else {
      const estRange = positive(barRange) ?? sigmaBar * quoteCenter
      const touchIntensity = clamp(
        0.2 + 0.65 * (estRange / Math.max(2 * halfSpread * quoteCenter, quoteCenter * 1e-6)),
        0.2,
        1.0,
      )
      const scaledTouch = clamp(touchIntensity * (0.65 + 0.35 * clamp(volMult, 0.5, 2)), 0.15, 1.0)
      bidFill = scaledTouch
      askFill = scaledTouch
    }

    const totalFillIntensity = 0.5 * (bidFill + askFill)
    const hasExplicitSpread = feeCarryPerBar !== null && feeCarryPerBar !== undefined && Number.isFinite(feeCarryPerBar)
    // Expected stationary multi-bar pairing edge vs bar drift toxicity (point-in-time regime estimator)
    const barDrift = Math.abs(mark - quoteCenter) / quoteCenter
    const spreadCapture = hasExplicitSpread ? Number(feeCarryPerBar) : 2 * halfSpread * totalFillIntensity * 0.72
    const makerFeeDrag = hasExplicitSpread ? 0 : 2 * resolvedMakerFee * totalFillIntensity
    const driftToxicity = Math.abs(bidFill - askFill) * Math.max(0, barDrift - halfSpread) * 0.65
    const adverseSelectionCost = hasExplicitSpread ? 0 : driftToxicity + sigmaBar * sigmaBar * 0.35 * totalFillIntensity
    const netCarryPerBar = spreadCapture - makerFeeDrag - adverseSelectionCost + resolvedFunding

    return {
      ledgerMode: 'cex-perp-mm',
      halfSpread,
      makerFeeRate: resolvedMakerFee,
      spreadCapture,
      makerFeeDrag,
      adverseSelectionCost,
      fundingCashflow: resolvedFunding,
      netCarryPerBar,
      bidFill,
      askFill,
    }
  }

  // onchain-v3-hedged physical ledger
  const rangeWidth = Math.min((high - low) / (2 * bandCost), 0.45)
  const ce = capitalEfficiency({ rangeWidth: Math.max(rangeWidth, 1e-4), skew: 1 })?.efficiency ?? 2
  const estRange = positive(barRange) ?? (bar ? Math.max(0, Number(bar.high) - Number(bar.low)) : sigmaBar * mark)
  const rangeTurnover = positive(estRange) ? Math.min(2, estRange / Math.max(high - low, mark * 1e-6)) : 0.5
  const safePoolFee = Number.isFinite(poolFeeTier) && poolFeeTier >= 0 ? Number(poolFeeTier) : 0.0005
  const resolvedSigmaJump = Number.isFinite(sigmaJumpBar) && sigmaJumpBar >= 0 ? Number(sigmaJumpBar) : 0
  const bleedCalc = computeExactConvexityBleed({
    price: mark,
    nextPrice: positive(nextPrice),
    sigmaDiffBar: Number.isFinite(sigmaDiffBar) && sigmaDiffBar >= 0 ? Number(sigmaDiffBar) : sigmaBar,
    sigmaJumpBar: resolvedSigmaJump,
    feeRate: safePoolFee,
    C: bandCost,
    r: bandRatio,
  })
  const hasExplicitPoolCarry =
    feeCarryPerBar !== null && feeCarryPerBar !== undefined && Number.isFinite(feeCarryPerBar)
  const effectiveVolMult = bleedCalc?.jumpTriggered && resolvedSigmaJump > 0 ? Math.min(volMult, 1) : volMult
  const poolFeeCarry = hasExplicitPoolCarry
    ? Number(feeCarryPerBar)
    : safePoolFee * rangeTurnover * effectiveVolMult * Math.sqrt(Math.min(ce, 16))
  const hasExplicitBleed =
    curvatureBleedPerBar !== null && curvatureBleedPerBar !== undefined && Number.isFinite(curvatureBleedPerBar)
  const rawBleedQuote = Math.max(0, bleedCalc?.totalBleed ?? 0)
  const exactJumpBleed = hasExplicitBleed ? Number(curvatureBleedPerBar) : rawBleedQuote / mark

  const hedgeTurnover = Math.min(1, sigmaBar * Math.sqrt(Math.min(ce, 16)) * 0.5)
  const hedgeTakerCost = (resolvedTakerFee + safeSlip) * hedgeTurnover
  const rebalanceProb = clamp(estRange / Math.max(high - low, mark * 1e-6), 0.05, 1)
  const resolvedGas = safeGas * rebalanceProb
  const lpInventory = uniswapV3Inventory({ markPrice: mark, lowerPrice: low, upperPrice: high, liquidity })
  const netCarryPerBar = poolFeeCarry - exactJumpBleed - hedgeTakerCost - resolvedGas + resolvedFunding

  return {
    ledgerMode: 'onchain-v3-hedged',
    poolFeeCarry,
    exactJumpBleed,
    sigmaJumpBar: resolvedSigmaJump,
    hedgeTakerCost,
    gasFriction: resolvedGas,
    fundingCashflow: resolvedFunding,
    netCarryPerBar,
    lpInventory,
    bleed: bleedCalc,
  }
}
