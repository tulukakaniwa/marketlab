import { solveFirstPassage } from '../market-model/firstPassage.js'
import { solveOuBarrierPassage } from '../formulas/ouBarrierPassage.js'

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

export function immediateFillPassage() {
  return {
    passageStatus: 'ready',
    passageMode: 'at-or-through-mark',
    fillBeforeTargetProb: 1,
    targetBeforeFillProb: 0,
    neitherProb: 0,
    medianSessionsToFill: 0,
  }
}

export function unavailableRungPassage(reason) {
  return {
    passageStatus: 'unavailable',
    passageMode: reason,
    fillBeforeTargetProb: null,
    targetBeforeFillProb: null,
    neitherProb: null,
    medianSessionsToFill: null,
  }
}

export function evaluateRungPassage({ order, causalState, horizonSessions, ouCtx }) {
  const spot = ouCtx?.spotPrice ?? causalState?.markPrice
  const limit = order.price
  const target = positive(order.targetPrice)
  if (!spot) return unavailableRungPassage('missing-mark-price')
  const tol = Math.max(spot, 1) * 1e-9

  if (order.side === 'buy') {
    if (limit >= spot - tol) return immediateFillPassage()
    if (target === null || !(limit < spot && spot < target)) return unavailableRungPassage('invalid-buy-corridor')
    if (ouCtx) {
      const ou = solveOuBarrierPassage({
        spotPrice: spot,
        anchorPrice: ouCtx.anchorPrice,
        stopPrice: target,
        targetPrice: limit,
        side: 'sell',
        kappaP: ouCtx.kappaP,
        muA: ouCtx.muA,
        sigmaAnnual: ouCtx.sigmaAnnual,
        barsPerYear: ouCtx.barsPerYear,
      })
      if (ou.valid && ou.residualU < 1e-8 && ou.relativeResidualM < 1e-8) {
        return {
          passageStatus: 'ready',
          passageMode: 'ou-absorbing-corridor',
          fillBeforeTargetProb: ou.uTargetProb,
          targetBeforeFillProb: ou.stopProb,
          neitherProb: 0,
          medianSessionsToFill: ou.expectedBars,
        }
      }
    }
    if (causalState?.status === 'ready' && horizonSessions) {
      const fp = solveFirstPassage({ state: causalState, lowerPrice: limit, upperPrice: target, horizonSessions })
      if (fp.status === 'ready') {
        return {
          passageStatus: 'ready',
          passageMode: 'absorbing-corridor',
          fillBeforeTargetProb: fp.lowerProbability,
          targetBeforeFillProb: fp.upperProbability,
          neitherProb: fp.survivalProbability,
          medianSessionsToFill: fp.conditionalMedianSessions.lower,
        }
      }
      return unavailableRungPassage(fp.reason ?? fp.status)
    }
    return unavailableRungPassage('solver-unavailable')
  }

  if (order.side === 'sell') {
    if (limit <= spot + tol) return immediateFillPassage()
    if (target === null || !(target < spot && spot < limit)) return unavailableRungPassage('invalid-sell-corridor')
    if (ouCtx) {
      const ou = solveOuBarrierPassage({
        spotPrice: spot,
        anchorPrice: ouCtx.anchorPrice,
        stopPrice: target,
        targetPrice: limit,
        side: 'buy',
        kappaP: ouCtx.kappaP,
        muA: ouCtx.muA,
        sigmaAnnual: ouCtx.sigmaAnnual,
        barsPerYear: ouCtx.barsPerYear,
      })
      if (ou.valid && ou.residualU < 1e-8 && ou.relativeResidualM < 1e-8) {
        return {
          passageStatus: 'ready',
          passageMode: 'ou-absorbing-corridor',
          fillBeforeTargetProb: ou.uTargetProb,
          targetBeforeFillProb: ou.stopProb,
          neitherProb: 0,
          medianSessionsToFill: ou.expectedBars,
        }
      }
    }
    if (causalState?.status === 'ready' && horizonSessions) {
      const fp = solveFirstPassage({ state: causalState, lowerPrice: target, upperPrice: limit, horizonSessions })
      if (fp.status === 'ready') {
        return {
          passageStatus: 'ready',
          passageMode: 'absorbing-corridor',
          fillBeforeTargetProb: fp.upperProbability,
          targetBeforeFillProb: fp.lowerProbability,
          neitherProb: fp.survivalProbability,
          medianSessionsToFill: fp.conditionalMedianSessions.upper,
        }
      }
      return unavailableRungPassage(fp.reason ?? fp.status)
    }
    return unavailableRungPassage('solver-unavailable')
  }

  return unavailableRungPassage('unknown-order-side')
}

export function evaluateMarkBarrierPassage({ side, stopPrice, targetPrice, causalState, horizonSessions, ouCtx }) {
  const spot = ouCtx?.spotPrice ?? causalState?.markPrice
  if (!spot || stopPrice === null || targetPrice === null) return null
  const validSide =
    (side === 'buy' && stopPrice < spot && spot < targetPrice) ||
    (side === 'sell' && targetPrice < spot && spot < stopPrice)
  if (!validSide) return null

  if (ouCtx) {
    const ou = solveOuBarrierPassage({
      spotPrice: spot,
      anchorPrice: ouCtx.anchorPrice,
      stopPrice,
      targetPrice,
      side,
      kappaP: ouCtx.kappaP,
      muA: ouCtx.muA,
      sigmaAnnual: ouCtx.sigmaAnnual,
      barsPerYear: ouCtx.barsPerYear,
    })
    if (ou.valid && ou.residualU < 1e-8 && ou.relativeResidualM < 1e-8) {
      return {
        status: 'ready',
        stopBeforeTargetProb: ou.stopProb,
        targetBeforeStopProb: ou.uTargetProb,
        survivalProb: 0,
        medianSessionsToTarget: ou.expectedBars,
        medianSessionsToStop: ou.expectedBars,
        uTargetProb: ou.uTargetProb,
        expectedBars: ou.expectedBars,
      }
    }
  }
  if (causalState?.status !== 'ready' || !horizonSessions) return null
  const fp = solveFirstPassage({
    state: causalState,
    lowerPrice: side === 'buy' ? stopPrice : targetPrice,
    upperPrice: side === 'buy' ? targetPrice : stopPrice,
    horizonSessions,
  })
  if (fp.status !== 'ready') return null
  return side === 'buy'
    ? {
        status: 'ready',
        stopBeforeTargetProb: fp.lowerProbability,
        targetBeforeStopProb: fp.upperProbability,
        survivalProb: fp.survivalProbability,
        medianSessionsToTarget: fp.conditionalMedianSessions.upper,
        medianSessionsToStop: fp.conditionalMedianSessions.lower,
      }
    : {
        status: 'ready',
        stopBeforeTargetProb: fp.upperProbability,
        targetBeforeStopProb: fp.lowerProbability,
        survivalProb: fp.survivalProbability,
        medianSessionsToTarget: fp.conditionalMedianSessions.lower,
        medianSessionsToStop: fp.conditionalMedianSessions.upper,
      }
}
