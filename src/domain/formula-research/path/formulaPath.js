import {
  blackScholes,
  capitalEfficiency,
  fullRangeV2ImpermanentLoss,
  getDeltaBands,
  rangeV3ImpermanentLoss,
  resolveAnnualBars,
  resolveDeltaSlope,
  uniswapV3Inventory,
} from '../../formulas/core.js'
import { resolveLpValuationSpec } from '../../lp/lpValuationSpec.js'
import { buildCostPath } from '../../market-data/cost.js'
import { buildFormulaModelContext, buildFormulaPointModelMetadata } from '../../market-data/modelVersion.js'
import { buildLpDataState } from '../../market-data/lpOnchain.js'
import { lpPoolCoverageMetrics } from '../../market-data/lpPoolMetrics.js'
import { resolveIntervalMinutes } from '../../market-data/tdpy.js'
import { classifyFormulaDeltaAvailability, classifyFormulaHorizonAvailability } from './formulaPathAvailability.js'
import { resolveFormulaPathCarry } from './formulaPathCarry.js'
import { resolveFormulaPathHorizon } from './formulaPathHorizon.js'
import { deriveFormulaPathLpResearchRange } from './formulaPathLpResearchRange.js'
import { resolveFormulaPathVolatility } from './formulaPathVolatility.js'
import { buildFieldStates, buildFormulaPathStatus, fieldState, normalizeInventory } from './formulaPathState.js'
export { FORMULA_PATH_CURVES, FORMULA_PATH_FIELDS } from './formulaPathFields.js'

export function buildFormulaPath(rows, input = {}) {
  if (!Array.isArray(rows) || rows.length < 2) return []
  const annualBars = resolveAnnualBars({
    barsPerYear: input.barsPerYear,
    tradingDaysPerYear: input.tradingDaysPerYear,
  })
  const intervalMinutes = positive(input.intervalMinutes) ?? positive(resolveIntervalMinutes(input.interval))
  const marketMode = input.marketMode ?? 'turnover-ewma-invariant'
  const deltaMode = input.deltaMode ?? 'exponential'
  const halfLifeBars = positive(input.costHalfLifeBars ?? input.halfLifeBars)
  const costOpts = halfLifeBars ? { mode: marketMode, halfLifeBars } : { mode: marketMode }
  const costPath = buildCostPath(rows, costOpts, annualBars)
  const costDistancePath = costPath.map((cost, index) =>
    cost?.anchor > 0 && rows[index]?.close > 0 ? (rows[index].close - cost.anchor) / cost.anchor : null,
  )
  const lpDataState = buildLpDataState(input.lpOnchainSnapshot)
  const lpValuation = resolveLpValuationSpec({ input, lpDataState })
  const lpPoolMetrics = lpPoolCoverageMetrics(lpDataState.poolCoverage)
  return rows.map((row, index) => {
    const metadata = buildFormulaPointModelMetadata({ costPoint: costPath[index], row, tradingDaysPerYear: annualBars })
    const { modelVersion, bandAnchor } = metadata
    const volatility = resolveFormulaPathVolatility({
      rows,
      index,
      costPoint: costPath[index],
      marketMode,
      barsPerYear: annualBars,
      tradingDaysPerYear: annualBars,
      volWindow: metadata.modelContext.windowSpec.vol,
      scenarioIv: input.pathUsesScenarioInputs ? input.iv : null,
    })
    const iv = volatility.value
    const horizon = resolveFormulaPathHorizon({
      rows,
      index,
      costPath,
      costDistancePath,
      marketMode,
      input,
      barsPerYear: input.barsPerYear !== undefined && input.barsPerYear !== null ? input.barsPerYear : annualBars,
      tdpy:
        input.tradingDaysPerYear !== undefined && input.tradingDaysPerYear !== null
          ? input.tradingDaysPerYear
          : annualBars,
    })
    const formulaHorizonSessions = horizon?.eligible ? horizon.modelHorizonSessions : null
    const horizonAvailability = classifyFormulaHorizonAvailability(horizon)
    const deltaSlope = resolveDeltaSlope(input)
    const feeRate = positive(input.replayFeeRate ?? input.feeRate) ?? 0
    const sigmaJumpBar = positive(input.sigmaJumpBar) ?? 0
    const deltaBands = formulaHorizonSessions
      ? getDeltaBands({
          entryPrice: bandAnchor,
          formulaHorizonSessions,
          iv,
          deltaSlope,
          barsPerYear: annualBars,
          tradingDaysPerYear: annualBars,
          feeRate,
          sigmaJumpBar,
          mode: deltaMode,
        })
      : null
    const deltaAvailability = classifyFormulaDeltaAvailability({
      deltaBands,
      horizonAvailability,
      volatilityAvailability: volatility,
      barsPerYear: annualBars,
      tradingDaysPerYear: annualBars,
      deltaSlope,
      deltaMode,
    })
    const modelContext = buildFormulaModelContext(metadata, {
      iv,
      ivSource: volatility.status === 'model-gate-failed' ? `${volatility.source}-degenerate-zero` : volatility.source,
      deltaSlope,
      deltaSlopeSource: Number.isFinite(deltaSlope) ? 'input' : 'missing',
      formulaHorizonSessions,
      horizon,
    })
    const horizonState = fieldState({
      source: 'dynamic-holding-state',
      status: horizonAvailability.status,
      inputMode: horizon?.mode ?? 'formula-derived',
      missingInputs: horizonAvailability.missingInputs,
      blockedReasons: horizonAvailability.blockedReasons,
      isSynthetic: true,
      context: horizon ? { ...horizon, modelVersion, ...modelContext } : null,
    })
    const deltaState = fieldState({
      source: 'delta-band',
      status: deltaAvailability.status,
      inputMode: horizon?.mode ?? 'formula-derived',
      missingInputs: deltaAvailability.missingInputs,
      blockedReasons: deltaAvailability.blockedReasons,
      isSynthetic: true,
      context: { horizon: horizon ?? null, modelVersion, ...modelContext },
    })
    const scenarioStrike = input.pathUsesScenarioInputs ? positive(input.strikePrice) : null
    const scenarioOptionTenorSessions = input.pathUsesScenarioInputs ? positive(input.optionTenorSessions) : null
    const optionScenarioReady = Boolean(scenarioStrike && scenarioOptionTenorSessions && iv && annualBars)
    const optionState = fieldState({
      source: 'option-greeks',
      status: optionScenarioReady ? 'research-only' : 'missing-input',
      inputMode: optionScenarioReady ? 'scenario' : 'missing-input',
      missingInputs: [
        'real-option-leg',
        scenarioStrike ? null : 'scenario-strike',
        scenarioOptionTenorSessions ? null : 'explicit-option-tenor-sessions',
        iv ? null : 'realized-volatility',
        annualBars ? null : 'trading-days-per-year',
      ].filter(Boolean),
    })
    const option = optionScenarioReady
      ? blackScholes({
          entryPrice: row.close,
          strikePrice: scenarioStrike,
          timeToExpirySessions: scenarioOptionTenorSessions,
          iv,
          riskFreeRate: Number(input.riskFreeRate) || 0,
          type: input.optionType,
          barsPerYear: annualBars,
          tradingDaysPerYear: annualBars,
        })
      : null
    const lpResearchRange = deriveFormulaPathLpResearchRange({
      bandAnchor,
      deltaBands,
      horizon,
      iv,
      barsPerYear: annualBars,
      tradingDaysPerYear: annualBars,
      deltaAvailability,
      deltaMode,
    })
    const lpDisplayRange = lpValuation.available
      ? {
          status: 'research-only',
          available: true,
          source: 'lp-inventory',
          inputMode: lpValuation.mode,
          isSynthetic: lpValuation.isSynthetic,
          missingInputs: [],
          executionAuthority: 'none',
          claimClass: 'scenario-proxy',
          lowerPrice: lpValuation.lowerPrice,
          upperPrice: lpValuation.upperPrice,
          availableAt: lpValuation.availableAt,
          valuationBasis: lpValuation.valuationBasis,
        }
      : lpResearchRange
    const rangeSpec = lpValuation.rangeSpec
    const positionLowerPrice = lpValuation.lowerPrice
    const positionUpperPrice = lpValuation.upperPrice
    const liquidity = lpValuation.liquidity
    const observedLpSnapshot = index === rows.length - 1
    const lpRealPrice = observedLpSnapshot ? positive(lpDataState.quotePrice) : null
    const lpPoolTurnover24h = observedLpSnapshot ? lpPoolMetrics.turnover24h : null
    const lpPoolTopReserveShare = observedLpSnapshot ? lpPoolMetrics.topReserveShare : null
    const lpState = fieldState({
      source: 'lp-inventory',
      status: lpValuation.available ? 'research-only' : 'missing-input',
      inputMode: lpValuation.mode,
      isSynthetic: lpValuation.isSynthetic,
      missingInputs: lpValuation.missingInputs,
      context: {
        valuationBasis: lpValuation.valuationBasis,
        availableAt: lpValuation.availableAt,
        declaredScenario: input.lpScenarioEnabled === true,
        pool: lpDataState.pool,
        blockNumber: lpDataState.blockNumber,
        fetchedAt: lpDataState.fetchedAt,
        quotePrice: lpDataState.quotePrice,
        quoteSymbol: lpDataState.quoteSymbol,
        poolCoverage: lpDataState.poolCoverage,
      },
    })
    const lpRangeState = fieldState({
      source: lpDisplayRange.source,
      status: lpDisplayRange.status,
      inputMode: lpDisplayRange.inputMode,
      isSynthetic: lpDisplayRange.isSynthetic,
      missingInputs: lpDisplayRange.missingInputs,
      blockedReasons: lpDisplayRange.blockedReasons,
      context: {
        ...lpDisplayRange,
        notAPosition: !lpValuation.available,
        valuationAuthority: 'none',
      },
    })
    const lpPoolState = fieldState({
      source: 'lp-pool-coverage',
      status: 'research-only',
      inputMode: lpDataState.inputMode,
      isSynthetic: lpDataState.inputMode === 'fallback',
      missingInputs: [
        lpDataState.inputMode === 'fallback' ? 'real-lp-pool' : null,
        'tick-liquidity-history',
        'lp-add-remove-events',
      ].filter(Boolean),
      context: {
        poolCoverage: lpDataState.poolCoverage,
        fetchedAt: lpDataState.fetchedAt,
        blockNumber: lpDataState.blockNumber,
      },
    })
    const lp = lpValuation.available
      ? uniswapV3Inventory({
          markPrice: row.close,
          lowerPrice: positionLowerPrice,
          upperPrice: positionUpperPrice,
          liquidity,
        })
      : null
    const ce = lpValuation.available
      ? capitalEfficiency({ rangeWidth: rangeSpec.rangeWidth, skew: rangeSpec.skew })
      : null
    const ilStartPrice = lpValuation.startPrice
    const fullRangeV2Il = lpValuation.available
      ? fullRangeV2ImpermanentLoss({
          markPrice: row.close,
          startPrice: ilStartPrice,
          liquidity,
        })
      : null
    const rangeV3Il = lpValuation.available
      ? rangeV3ImpermanentLoss({
          markPrice: row.close,
          startPrice: ilStartPrice,
          lowerPrice: positionLowerPrice,
          upperPrice: positionUpperPrice,
          liquidity,
        })
      : null
    const { funding, carry, fundingState, carryState } = resolveFormulaPathCarry({
      input,
      horizon,
      formulaHorizonSessions,
      intervalMinutes,
    })

    const fieldStates = buildFieldStates({
      volatilityState: fieldState({
        source: 'volatility',
        status: volatility.status,
        inputMode: volatility.inputMode,
        missingInputs: volatility.missingInputs,
        blockedReasons: volatility.blockedReasons,
        isSynthetic: volatility.isSynthetic,
        context: volatility,
      }),
      horizonState,
      deltaState,
      optionState,
      lpRangeState,
      lpState,
      lpPoolState,
      fundingState,
      carryState,
    })
    return {
      modelVersion,
      modelContext,
      date: row.date,
      bandAnchor: finite(bandAnchor),
      costAnchor: finite(costPath[index]?.anchor),
      costUpper: finite(costPath[index]?.upper),
      costLower: finite(costPath[index]?.lower),
      iv: finite(iv),
      formulaHorizonSessions: finite(formulaHorizonSessions),
      recoveryFraction: finite(horizon?.recoveryFraction),
      deltaLower: finite(deltaBands?.long.low),
      deltaCost: finite(deltaBands?.long.cost),
      deltaUpper: finite(deltaBands?.long.high),
      deltaShortLower: finite(deltaBands?.short?.low),
      deltaShortCost: finite(deltaBands?.short?.cost),
      deltaShortUpper: finite(deltaBands?.short?.high),
      deltaCurvature: finite(deltaBands?.long.curvatureAtEntry),
      deltaCurvatureBleedPerBar: finite(
        deltaBands?.long?.exactBleed?.totalBleed ?? deltaBands?.long?.curvatureBleedPerBar,
      ),
      deltaExactBleedRate: finite(
        deltaBands?.long?.exactBleed && bandAnchor > 0
          ? deltaBands.long.exactBleed.totalBleed / bandAnchor
          : deltaBands?.long?.curvatureBleedRatePerBar,
      ),
      barsPerYear: finite(annualBars),
      optionDelta: finite(option?.optionDelta),
      optionGamma: finite(option?.optionGamma),
      optionThetaPerSession: finite(option?.optionThetaPerSession),
      lpLowerPrice: finite(lpDisplayRange.lowerPrice),
      lpUpperPrice: finite(lpDisplayRange.upperPrice),
      lpValue: finite(lp?.value),
      lpInventoryDeltaToken0: finite(lp?.inventoryDeltaToken0),
      lpNormalizedDelta: finite(normalizeInventory(lp, row.close)),
      lpRealPrice: finite(lpRealPrice),
      lpRealDivergence: finite(lpRealPrice ? (row.close - lpRealPrice) / lpRealPrice : null),
      lpPoolTurnover24h: finite(lpPoolTurnover24h),
      lpPoolTopReserveShare: finite(lpPoolTopReserveShare),
      capitalEfficiency: finite(ce?.efficiency),
      fullRangeV2IlProxy: finite(fullRangeV2Il?.fullRangeV2IlProxy),
      rangeV3Il: finite(rangeV3Il?.rangeV3Il),
      netLpEfficiency: null,
      fundingBasis: finite(funding?.basisFraction),
      cumulativeFundingProxy: finite(funding?.cumulativeFundingProxy),
      netCarry: finite(carry?.netReturn),
      breakEvenFundingNetCostReturn: finite(carry?.breakEvenFundingNetCostReturn),
      status: buildFormulaPathStatus({
        horizonState,
        deltaState,
        optionState,
        fundingState,
        lpRangeState,
        lpState,
        lpPoolState,
      }),
      fieldStates,
    }
  })
}

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

function finite(value) {
  return Number.isFinite(value) ? value : null
}
