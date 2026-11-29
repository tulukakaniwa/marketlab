import { resolveDualLedgerForState, resolveLpFrontierMetrics } from './intradayLpHybridHelpers.js'

const LP_CARRY_BLEED_MULTIPLIER = 1.15
const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)

function transitionResult({
  mode,
  side = null,
  withdrawLp,
  nextStrategyId,
  carryToBleedRatio,
  netCarryPerBar,
  resolvedBleed,
  frontierFields,
  anchorDivergence,
  anchorsConverged,
  lpInventory = null,
}) {
  return {
    mode,
    ...(side ? { side } : {}),
    withdrawLp,
    nextStrategyId,
    carryToBleedRatio,
    netCarryPerBar,
    curvatureBleedPerBar: resolvedBleed,
    ...frontierFields,
    anchorDivergence,
    anchorsConverged,
    lpInventory,
  }
}

/**
 * Pure point-in-time state transition decision for Strategy 3 (intraday-lp-hybrid):
 * Uses strict Dual Physical Ledger ('cex-perp-mm' default vs 'onchain-v3-hedged')
 * and supports bidirectional transitions (breakout long/short & pin-sniper long/short).
 */
export function evaluateIntradayLpState({
  ledgerMode = 'cex-perp-mm',
  markPrice,
  utc24hVwap,
  funding8hVwap,
  deltaLow,
  deltaHigh,
  costLow = null,
  costHigh = null,
  feeCarryPerBar = null,
  fundingCarryPerBar = null,
  fundingRate = 0,
  curvatureBleedPerBar = null,
  bar = null,
  atrWick = null,
  barVol = null,
  annualVol = null,
  barsPerYear = null,
  nextPrice = null,
  sigmaDiffBar = null,
  sigmaJumpBar = 0,
  liquidity = 1,
  currentlyInLp = false,
  maxAnchorDivergence = null,
  slotVolumeRatio = 1,
  poolFeeTier = 0.0005,
  feeRate = 0.001,
  makerFeeRate = null,
  takerFeeRate = null,
  slippageRate = 0.0002,
  gasFriction = 0.0005,
  barRange = null,
  arbFriction = 0,
  rebalanceCost = 0,
} = {}) {
  const resolvedMode = ledgerMode === 'onchain-v3-hedged' ? 'onchain-v3-hedged' : 'cex-perp-mm'
  const mark = pos(markPrice)
  const low = pos(deltaLow)
  const high = pos(deltaHigh)
  if (!mark || !low || !high || high <= low) {
    return {
      mode: 'flat',
      ledgerMode: resolvedMode,
      withdrawLp: Boolean(currentlyInLp),
      nextStrategyId: 'flat',
      carryToBleedRatio: null,
      netCarryPerBar: 0,
      curvatureBleedPerBar: null,
      rawCurvatureBleedPerBar: null,
      bleedAttenuationFactor: 1,
      deadzoneRatio: 0,
      gammaNorm: 0,
      hysteresisBuffer: 0,
      anchorDivergence: null,
      anchorsConverged: false,
      lpInventory: null,
      ledger: null,
    }
  }

  const bandCost = Math.sqrt(low * high)
  const bandRatio = Math.sqrt(high / low)
  const frontier = resolveLpFrontierMetrics({
    mark,
    bandCost,
    bandRatio,
    curvatureBleedPerBar,
    barVol,
    annualVol,
    barsPerYear,
    arbFriction,
    rebalanceCost,
  })
  const ledger = resolveDualLedgerForState({
    ledgerMode: resolvedMode,
    mark,
    low,
    high,
    bar,
    barRange,
    atrWick,
    barVol,
    annualVol,
    barsPerYear,
    nextPrice,
    sigmaDiffBar,
    sigmaJumpBar,
    feeRate,
    makerFeeRate,
    takerFeeRate,
    slippageRate,
    gasFriction,
    fundingRate,
    fundingCarryPerBar,
    slotVolumeRatio,
    liquidity,
    poolFeeTier,
    feeCarryPerBar,
    curvatureBleedPerBar,
  })
  const resolvedBleed =
    resolvedMode === 'onchain-v3-hedged' ? (ledger.exactJumpBleed ?? frontier.effectiveBleed) : frontier.effectiveBleed
  const netCarryPerBar = ledger.netCarryPerBar
  const carryToBleedRatio = pos(resolvedBleed) !== null ? netCarryPerBar / resolvedBleed : null

  const v24 = pos(utc24hVwap)
  const v8 = pos(funding8hVwap)
  const anchorMid = v24 && v8 ? Math.sqrt(v24 * v8) : (v24 ?? v8 ?? mark)
  const anchorDivergence = v24 && v8 ? Math.abs(v24 - v8) / anchorMid : 0
  const bandHalfWidth = (high - low) / (2 * bandCost)
  const safeHyst = currentlyInLp && frontier.hysteresisBuffer > 0 ? Math.min(frontier.hysteresisBuffer, 0.25) : 0
  const convergenceCap = (pos(maxAnchorDivergence) ?? Math.min(0.5 * bandHalfWidth, 0.025)) * (1 + safeHyst)
  const anchorsConverged = anchorDivergence <= convergenceCap
  const frontierFields = {
    ledgerMode: resolvedMode,
    ledger,
    rawCurvatureBleedPerBar: frontier.rawBleed,
    bleedAttenuationFactor: frontier.attenuationFactor,
    deadzoneRatio: frontier.deadzoneRatio,
    gammaNorm: frontier.gammaNorm,
    hysteresisBuffer: frontier.hysteresisBuffer,
  }
  const baseArgs = {
    carryToBleedRatio,
    netCarryPerBar,
    resolvedBleed,
    frontierFields,
    anchorDivergence,
    anchorsConverged,
  }

  const bOpen = pos(bar?.open)
  const bHigh = pos(bar?.high)
  const bLow = pos(bar?.low)
  const bClose = pos(bar?.close) ?? mark
  const hasLogRange = bOpen && bHigh && bLow && bHigh > bLow
  const logSpan = hasLogRange ? Math.log(bHigh / bLow) : 0
  const isUpperPinCandle =
    hasLogRange &&
    logSpan > 0 &&
    Math.log(bHigh / Math.max(bOpen, bClose)) / logSpan >= 0.4 &&
    Math.log(bHigh / bClose) / logSpan >= 0.45
  const isLowerPinCandle =
    hasLogRange &&
    logSpan > 0 &&
    Math.log(Math.min(bOpen, bClose) / bLow) / logSpan >= 0.4 &&
    Math.log(bClose / bLow) / logSpan >= 0.45

  const hystFactor = 1 + safeHyst
  const upperCostTrigger = pos(costHigh) !== null ? pos(costHigh) * hystFactor : null
  const lowerCostTrigger = pos(costLow) !== null ? pos(costLow) / hystFactor : null

  if (mark >= high) {
    if (isUpperPinCandle) {
      return transitionResult({
        ...baseArgs,
        mode: 'pin-sniper',
        side: 'sell',
        withdrawLp: Boolean(currentlyInLp),
        nextStrategyId: 'intraday-pin-sniper',
      })
    }
    return transitionResult({
      ...baseArgs,
      mode: 'breakout-trend',
      side: 'buy',
      withdrawLp: Boolean(currentlyInLp),
      nextStrategyId: 'session-squeeze-breakout',
    })
  }
  if (mark <= low) {
    if (isLowerPinCandle) {
      return transitionResult({
        ...baseArgs,
        mode: 'pin-sniper',
        side: 'buy',
        withdrawLp: Boolean(currentlyInLp),
        nextStrategyId: 'intraday-pin-sniper',
      })
    }
    return transitionResult({
      ...baseArgs,
      mode: 'breakout-trend',
      side: 'sell',
      withdrawLp: Boolean(currentlyInLp),
      nextStrategyId: 'session-squeeze-breakout',
    })
  }
  if (upperCostTrigger !== null && mark > upperCostTrigger) {
    return transitionResult({
      ...baseArgs,
      mode: 'breakout-trend',
      side: 'buy',
      withdrawLp: Boolean(currentlyInLp),
      nextStrategyId: 'session-squeeze-breakout',
    })
  }
  if (lowerCostTrigger !== null && mark < lowerCostTrigger) {
    return transitionResult({
      ...baseArgs,
      mode: 'breakout-trend',
      side: 'sell',
      withdrawLp: Boolean(currentlyInLp),
      nextStrategyId: 'session-squeeze-breakout',
    })
  }

  const carryBeatsBleed =
    resolvedMode === 'onchain-v3-hedged'
      ? pos(resolvedBleed) !== null
        ? ledger.poolFeeCarry + ledger.fundingCashflow - ledger.hedgeTakerCost - ledger.gasFriction >
          LP_CARRY_BLEED_MULTIPLIER * resolvedBleed
        : netCarryPerBar > 0
      : pos(resolvedBleed) !== null
        ? netCarryPerBar > LP_CARRY_BLEED_MULTIPLIER * resolvedBleed
        : netCarryPerBar > 0
  const hasTailJumpShock = Number(sigmaJumpBar) >= Math.max(0.01, Number(sigmaDiffBar ?? 0))
  const jumpExitTriggered =
    resolvedMode === 'onchain-v3-hedged' &&
    Boolean(ledger?.bleed?.jumpTriggered) &&
    Number(sigmaJumpBar) > 0 &&
    (hasTailJumpShock ||
      !carryBeatsBleed ||
      (carryToBleedRatio !== null && carryToBleedRatio < LP_CARRY_BLEED_MULTIPLIER))

  if (jumpExitTriggered) {
    return transitionResult({
      ...baseArgs,
      mode: 'flat',
      withdrawLp: Boolean(currentlyInLp),
      nextStrategyId: currentlyInLp ? null : 'flat',
    })
  }

  if (anchorsConverged && carryBeatsBleed) {
    return transitionResult({
      ...baseArgs,
      mode: 'lp-carry',
      withdrawLp: false,
      nextStrategyId: 'intraday-lp-hybrid',
      lpInventory: resolvedMode === 'onchain-v3-hedged' ? ledger.lpInventory : null,
    })
  }
  return transitionResult({ ...baseArgs, mode: 'flat', withdrawLp: Boolean(currentlyInLp), nextStrategyId: 'flat' })
}
