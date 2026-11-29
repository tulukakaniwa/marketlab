import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  estimateCumulativeFundingProxy,
  getDeltaBands,
  portfolioValue,
  uniswapV2Inventory,
  uniswapV3Inventory,
} from '../src/domain/formulas/core.js'
import { getExponentialDeltaBands, invertExponentialDeltaBand } from '../src/domain/formulas/exponentialDeltaBands.js'
import { computeExactConvexityBleed } from '../src/domain/formulas/exactConvexityBleed.js'
import { decomposeAnchoredMeanReversion } from '../src/domain/formulas/orthogonalMeanReversion.js'
import { solveOuBarrierPassage } from '../src/domain/formulas/ouBarrierPassage.js'
import { optimizeConditionalLadderWeights } from '../src/domain/strategy-planning/conditionalLadderOptimizer.js'
import { evaluateDualLedgerCarry } from '../src/domain/strategy-planning/dualPhysicalLedger.js'
import { solveTailAwareWoodburyPrecision } from '../src/domain/formulas/tailWoodburyPrecision.js'
import { evaluateAllFormulaPrds, FORMULA_PRD_IDS } from '../src/domain/formula-research/formulaPrdCatalog.js'
import { formulaStages } from '../src/domain/formulas/registry.js'
import { buildMarketState, buildMarketStatePath } from '../src/domain/market-data/cost.js'
import { buildFormulaPath } from '../src/domain/formula-research/path/formulaPath.js'
import { parseBinanceKlines, parseCsvText } from '../src/domain/market-data/ohlcv.js'
import { buildDecisionGraph, strategyProfileList } from '../src/domain/strategy-planning/orderPlan.js'

const bands = getDeltaBands({
  entryPrice: 100,
  formulaHorizonSessions: 30,
  iv: 1,
  deltaSlope: 0.3,
  tradingDaysPerYear: 365,
})
assert.ok(bands.long.low < bands.long.cost)
assert.ok(bands.long.cost < bands.long.high)
assert.ok(bands.short.low < bands.short.cost)
assert.ok(bands.short.cost < bands.short.high)
assert.ok(formulaStages.length >= 12)
assert.deepEqual(
  strategyProfileList.map((profile) => profile.id),
  ['conservative', 'balanced', 'aggressive', 'custom'],
)

const highVolBands = getExponentialDeltaBands({
  entryPrice: 100,
  formulaHorizonSessions: 500,
  iv: 3,
  deltaSlope: 0.3,
  barsPerYear: 365,
})
assert.ok(highVolBands.omega > 1 && Number.isFinite(highVolBands.long.high))
const inverted = invertExponentialDeltaBand({
  lowerPrice: highVolBands.long.low,
  upperPrice: highVolBands.long.high,
  formulaHorizonSessions: 500,
  deltaSlope: 0.3,
  barsPerYear: 365,
})
assert.ok(Math.abs(inverted.impliedVol - 3) < 1e-6)
const bleed = computeExactConvexityBleed({
  price: 100,
  nextPrice: 85,
  C: highVolBands.long.cost,
  r: highVolBands.long.ratio,
})
assert.ok(bleed.totalBleed >= 0)

const ouSeries = Array.from({ length: 80 }, (_, t) => 100 + 8 * Math.exp(-0.12 * t) * Math.cos(t * 0.4))
const ortho = decomposeAnchoredMeanReversion({
  priceSeries: ouSeries,
  anchorSeries: ouSeries.map(() => 100),
  minTStat: 1.5,
})
assert.equal(ortho.valid, true)
assert.ok(ortho.kappaPAdj > 0 && ortho.halfLifeBars > 0)

const barrier = solveOuBarrierPassage({
  spotPrice: 100,
  stopPrice: 90,
  targetPrice: 110,
  anchorPrice: 100,
  kappaP: 0.08,
  sigmaAnnual: 0.35,
  barsPerYear: 365,
})
assert.ok(barrier.uTargetProb > 0 && barrier.uTargetProb < 1)
assert.ok(Math.abs(barrier.uTargetProb + barrier.stopProb - 1) < 1e-9)

const optLadder = optimizeConditionalLadderWeights({
  spotPrice: 100,
  targetPrice: 105,
  stopPrice: 96,
  anchorPrice: 102,
  kappaP: 0.1,
  sigmaAnnual: 0.35,
  barsPerYear: 365,
  feeRate: 0.0002,
  rungs: [{ price: 99 }, { price: 98 }, { price: 97 }],
})
assert.ok(optLadder.weights.every((w) => w >= 0 && w <= 1))

const dual = evaluateDualLedgerCarry({
  ledgerMode: 'cex-perp-mm',
  markPrice: 100,
  deltaLow: 95,
  deltaHigh: 105,
  annualVol: 0.35,
  barsPerYear: 365,
  makerFeeRate: 0.0002,
  fundingRate: 0.0001,
})
assert.equal(dual.ledgerMode, 'cex-perp-mm')
const wbReturnsA = Array.from({ length: 24 }, (_, t) => (t % 6 === 5 ? -0.045 : 0.008 * Math.sin(t)))
const wbReturnsB = Array.from({ length: 24 }, (_, t) => (t % 6 === 5 ? -0.04 : 0.006 * Math.cos(t)))
const woodbury = solveTailAwareWoodburyPrecision({
  returnsMatrix: [
    { symbol: 'A', returns: wbReturnsA },
    { symbol: 'B', returns: wbReturnsB },
  ],
  minSamples: 10,
})
assert.equal(woodbury?.status, 'ready')
assert.equal(woodbury?.operator?.precisionDiag?.length, 2)
assert.equal(evaluateAllFormulaPrds({}).length, FORMULA_PRD_IDS.length)

const lpV3 = uniswapV3Inventory({ markPrice: 100, lowerPrice: 80, upperPrice: 120, liquidity: 10 })
assert.ok(lpV3.token0 > 0)
assert.ok(lpV3.token1 > 0)
assert.ok(Number.isFinite(lpV3.value))
assert.equal(lpV3.inventoryDeltaToken0, lpV3.token0)
assert.equal(Object.hasOwn(lpV3, 'delta'), false)

const lpV2 = uniswapV2Inventory({
  markPrice: 100,
  startPrice: 90,
  liquidity: 10,
  hedgeSize: 0.25,
  feeIncomeQuote: 0,
})
assert.equal(lpV2.lpInventoryDeltaToken0, 1)
assert.equal(lpV2.netInventoryDeltaToken0, 0.75)
assert.equal(Object.hasOwn(lpV2, 'delta'), false)

const funding = estimateCumulativeFundingProxy({ perpTwap: 101, spotTwap: 100, horizonHours: 8 })
assert.ok(funding.cumulativeFundingProxy > 0)
assert.ok(
  Number.isFinite(
    portfolioValue({
      lpValue: lpV3.value,
      optionValue: 1.2,
      fundingCashflowQuote: -0.1,
    }),
  ),
)

const csv = await readFile(new URL('../public/data/btcusdt-1d-2017-2025.csv', import.meta.url), 'utf8')
const rows = parseBinanceKlines(csv)
assert.ok(rows.length > 3000)
assert.equal(rows[0].date, '2017-08-17')
assert.equal(rows.at(-1).date, '2025-12-31')

const parsed = parseCsvText(`date,open,high,low,close,volume
2026-01-01,100,105,99,104,120
2026-01-02,104,106,103,105,0
`)
assert.equal(parsed.length, 2)

const nvda = parseCsvText(await readFile(new URL('../public/data/NVDA-1d.csv', import.meta.url), 'utf8'))
const tsla = parseCsvText(await readFile(new URL('../public/data/TSLA-1d.csv', import.meta.url), 'utf8'))
assert.ok(nvda.length >= 1000)
assert.ok(tsla.length >= 1000)
assert.ok(nvda[0].date <= '2021-01-10')
assert.ok(tsla[0].date <= '2021-01-10')
assert.ok(nvda.at(-1).date >= '2026-05-11')
assert.ok(tsla.at(-1).date >= '2026-05-11')

const market = buildMarketState(rows, 365)
const marketPath = buildMarketStatePath(rows, 365)
assert.ok(Number.isFinite(market.costAnchor))
assert.ok(Number.isFinite(market.annualVol))
assert.ok(Number.isFinite(market.atrPercent))
assert.equal(marketPath.length, rows.length)
assert.ok(Math.abs(marketPath.at(-1).costAnchor - market.costAnchor) < 1e-9)

const graph = buildDecisionGraph({
  market,
  input: {
    entryPrice: market.markPrice,
    formulaHorizonSessions: 30,
    horizonMode: 'explicit-scenario',
    iv: market.annualVol,
    deltaSlope: 0.3,
    exitTargetReturn: 0,
    capital: 10000,
    baseNotional: 0,
    strategyProfile: 'balanced',
    strikePrice: market.markPrice * 1.05,
    riskFreeRate: 0.04,
    optionType: 'put',
    hedgeSize: 0,
    fees: 0,
    tradingDaysPerYear: 365,
  },
})
assert.ok(['buy', 'sell', null].includes(graph.decision.timing.side))
assert.ok(Array.isArray(graph.decision.triggeredConditions))
assert.ok(Array.isArray(graph.decision.blockedReasons))
assert.ok(Array.isArray(graph.decision.missingInputs))
if (graph.position.side) {
  assert.ok(graph.position.maxNotional === null || Number.isFinite(graph.position.maxNotional))
  assert.ok(graph.position.riskBudget === null || Number.isFinite(graph.position.riskBudget))
}
assert.equal(
  graph.plan.primaryOrders.every((order) => Number.isFinite(order.price)),
  true,
)
assert.equal(
  graph.plan.primaryOrders.every((order) => Number.isFinite(order.expectedProfit)),
  true,
)
if (graph.decision.timing.side === 'sell') {
  assert.ok(graph.plan.sellOrders.length === graph.plan.primaryOrders.length)
  assert.equal(graph.plan.buyOrders.length, 0)
} else if (graph.decision.timing.side === 'buy') {
  assert.ok(graph.plan.buyOrders.length === graph.plan.primaryOrders.length)
  assert.equal(graph.plan.sellOrders.length, 0)
}

const formulaPathInput = {
  entryPrice: market.markPrice,
  formulaHorizonSessions: 30,
  optionTenorSessions: 30,
  iv: market.annualVol,
  deltaSlope: 0.3,
  exitTargetReturn: 0,
  strikePrice: market.markPrice * 1.05,
  riskFreeRate: 0.04,
  optionType: 'put',
  lpScenarioEnabled: true,
  lpScenarioStartPrice: market.costAnchor,
  lpScenarioRangeWidth: 0.1,
  lpScenarioSkew: 1,
  lpScenarioLiquidity: 1,
  pathUsesScenarioInputs: true,
  tradingDaysPerYear: 365,
}
const formulaPath = buildFormulaPath(rows, formulaPathInput)
assert.equal(formulaPath.length, rows.length)
assert.ok(formulaPath.some((row) => Number.isFinite(row.deltaUpper)))
assert.ok(formulaPath.some((row) => Number.isFinite(row.optionDelta)))
assert.ok(formulaPath.some((row) => Number.isFinite(row.lpNormalizedDelta)))
const noLpPositionPath = buildFormulaPath(rows.slice(-120), {
  ...formulaPathInput,
  lpScenarioEnabled: false,
})
assert.equal(
  noLpPositionPath.some((row) => Number.isFinite(row.lpNormalizedDelta)),
  false,
)
assert.equal(
  noLpPositionPath.at(-1).fieldStates.lpValue.missingInputs.includes('declared-lp-scenario-or-complete-position'),
  true,
)
assert.equal(
  formulaPath.some((row) => Number.isFinite(row.cumulativeFundingProxy)),
  false,
)
assert.equal(formulaPath.at(-1).fieldStates.cumulativeFundingProxy.missingInputs.includes('perpTwap'), true)
const fundingFormulaPath = buildFormulaPath(rows.slice(-220), {
  entryPrice: market.markPrice,
  formulaHorizonSessions: 1,
  optionTenorSessions: 1,
  iv: market.annualVol,
  deltaSlope: 0.3,
  exitTargetReturn: 0,
  perpTwap: 101,
  spotTwap: 100,
  fundingPositionSide: 'short',
  fundingSessionDurationHours: 24,
  fundingSessionCalendarId: 'CRYPTO-UTC-24H',
  recoveryNotionalBasis: 'cycle-start-quote-notional',
  fundingNotionalBasis: 'cycle-start-quote-notional',
  pathUsesScenarioInputs: false,
  tradingDaysPerYear: 365,
})
assert.ok(fundingFormulaPath.some((row) => Number.isFinite(row.cumulativeFundingProxy)))
assert.ok(fundingFormulaPath.some((row) => Number.isFinite(row.netCarry)))
assert.equal(
  formulaPath.every((row) => {
    if (![row.deltaLower, row.deltaCost, row.deltaUpper].every(Number.isFinite)) return true
    return row.deltaLower < row.deltaCost && row.deltaCost < row.deltaUpper
  }),
  true,
)
const earlyPath = formulaPath.find((row) => row.date === '2018-01-01')
const latePath = formulaPath.at(-1)
assert.notEqual(earlyPath?.bandAnchor, latePath?.bandAnchor)
assert.ok(Number.isFinite(earlyPath.optionDelta))

console.log('domain verification passed')
