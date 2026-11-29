import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildCostPath, buildMarketStatePath } from '../domain/market-data/cost.js'
import { buildFormulaPath } from '../domain/formula-research/path/formulaPath.js'
import { LEGACY_MARKET_MODEL_VERSION, MARKET_MODEL_VERSION } from '../domain/market-data/modelVersion.js'
import { loadCsv } from './helpers/loadCsv.js'
import { LEGACY_GOLDENS, V2_GOLDENS } from './helpers/modelVersionGoldens.js'

for (const golden of V2_GOLDENS) {
  describe(`${golden.symbol} ${MARKET_MODEL_VERSION} golden`, () => {
    const rows = loadCsv(golden.path).filter((row) => row.date <= golden.latestDate)
    const marketPath = buildMarketStatePath(rows, golden.tradingDaysPerYear)
    const costPath = buildCostPath(rows, null, golden.tradingDaysPerYear)
    const formulaPath = buildFormulaPath(rows, {
      deltaSlope: 0.3,
      tradingDaysPerYear: golden.tradingDaysPerYear,
    })
    const latestMarket = marketPath.at(-1)
    const latestCost = costPath.at(-1)
    const latestFormula = formulaPath.at(-1)
    const july2 = formulaPath.find((point) => point.date === '2026-07-02')
    const latestEligible = formulaPath.find((point) => point.date === golden.latestEligible.date)

    it('显式携带 v2 模型版本、invariant 窗口、Delta 锚、tdpy 与观察日', () => {
      expect(rows).toHaveLength(golden.rows)
      for (const point of [latestMarket, latestCost]) {
        expect(point.modelVersion).toBe(MARKET_MODEL_VERSION)
        expect(point.modelContext).toMatchObject({
          windowSpec: {
            ...golden.latestWindow,
            mode: 'turnover-ewma-invariant',
            halfLifeBars: 16,
            visiblePrefixRows: golden.rows,
            futureRowsUsed: false,
          },
          deltaAnchorSource: 'turnover-ewma-invariant-cost-anchor',
          tradingDaysPerYear: golden.tradingDaysPerYear,
          observationDate: golden.latestDate,
        })
      }
      expect(latestFormula.modelVersion).toBe(MARKET_MODEL_VERSION)
      expect(latestFormula.modelContext).toMatchObject({
        windowSpec: {
          ...golden.latestWindow,
          mode: 'turnover-ewma-invariant',
          visiblePrefixRows: golden.rows,
          futureRowsUsed: false,
        },
        deltaAnchorSource: 'turnover-ewma-invariant-cost-anchor',
        tradingDaysPerYear: golden.tradingDaysPerYear,
        observationDate: golden.latestDate,
        bandAnchor: latestFormula.costAnchor,
        deltaSlope: { value: 0.3, source: 'input' },
        formulaHorizon: {
          status: golden.latestGate.horizonStatus,
          mode: 'formula-derived',
        },
      })
      expect(latestEligible.modelContext.formulaHorizon).toMatchObject({
        sessions: golden.latestEligible.horizonSessions,
        mode: 'formula-derived',
        status: 'eligible',
        side: golden.latestEligible.side,
        cycleStartPrice: golden.latestEligible.cycleStartPrice,
        targetPrice: golden.latestEligible.targetPrice,
      })
      expect(july2.modelContext).toMatchObject({
        windowSpec: {
          ...golden.july2.window,
          mode: 'turnover-ewma-invariant',
          visiblePrefixRows: golden.july2.prefixRows,
          futureRowsUsed: false,
        },
        deltaAnchorSource: 'turnover-ewma-invariant-cost-anchor',
        tradingDaysPerYear: golden.tradingDaysPerYear,
        observationDate: '2026-07-02',
        bandAnchor: july2.costAnchor,
        deltaSlope: { value: 0.3, source: 'input' },
        formulaHorizon: {
          status: golden.july2.horizonStatus,
          mode: 'formula-derived',
        },
      })
    })

    it('锁定最新 v2 成本带、正交门禁与双向指数 GetDelta 上下沿', () => {
      expect(roundCost(latestMarket)).toEqual(golden.latestCost)
      expect(roundCostPoint(latestCost)).toEqual(golden.latestCost)
      expect(round(latestFormula.iv)).toBe(golden.latestGate.iv)
      expect(latestFormula.fieldStates.formulaHorizonSessions.context.reason).toBe(golden.latestGate.horizonReason)
      expect(round(july2.iv)).toBe(golden.july2.iv)
      expect(july2.fieldStates.formulaHorizonSessions.context.reason).toBe(golden.july2.horizonReason)
      expect({
        horizonSessions: latestEligible.formulaHorizonSessions,
        recoveryFraction: round(latestEligible.recoveryFraction),
        deltaLower: round(latestEligible.deltaLower),
        deltaUpper: round(latestEligible.deltaUpper),
        deltaShortLower: round(latestEligible.deltaShortLower),
        deltaShortUpper: round(latestEligible.deltaShortUpper),
        lpLower: round(latestEligible.lpLowerPrice),
        lpUpper: round(latestEligible.lpUpperPrice),
      }).toEqual({
        horizonSessions: golden.latestEligible.horizonSessions,
        recoveryFraction: golden.latestEligible.recoveryFraction,
        deltaLower: golden.latestEligible.deltaLower,
        deltaUpper: golden.latestEligible.deltaUpper,
        deltaShortLower: golden.latestEligible.deltaShortLower,
        deltaShortUpper: golden.latestEligible.deltaShortUpper,
        lpLower: golden.latestEligible.lpLower,
        lpUpper: golden.latestEligible.lpUpper,
      })
    })

    it('锁定最新 v2 Delta fieldState 与路径摘要', () => {
      expect(deltaStateGolden(latestFormula.fieldStates.deltaUpper)).toEqual({
        source: 'delta-band',
        status: golden.latestGate.deltaUpperStatus,
        inputMode: 'formula-derived',
        missingInputs: [],
        blockedReasons: golden.latestGate.blockedReasons,
        isSynthetic: true,
        modelVersion: MARKET_MODEL_VERSION,
        deltaAnchorSource: 'turnover-ewma-invariant-cost-anchor',
        tradingDaysPerYear: golden.tradingDaysPerYear,
        observationDate: golden.latestDate,
        horizonStatus: golden.latestGate.horizonStatus,
        horizonReason: golden.latestGate.horizonReason,
        horizonSampleSize: latestFormula.fieldStates.formulaHorizonSessions.context.meanReversion.sampleSize,
      })
      expect(deltaCoverage(formulaPath)).toEqual(golden.deltaCoverage)
      expect(formulaPathV2Digest(formulaPath)).toBe(golden.pathDigest)
    })
  })
}

for (const golden of LEGACY_GOLDENS) {
  describe(`${golden.symbol} ${LEGACY_MARKET_MODEL_VERSION} explicit-legacy golden`, () => {
    const rows = loadCsv(golden.path).filter((row) => row.date <= golden.latestDate)
    const marketPath = buildMarketStatePath(rows, {
      tradingDaysPerYear: golden.tradingDaysPerYear,
      mode: 'adaptive-prefix',
    })
    const costPath = buildCostPath(rows, { mode: 'adaptive-prefix' }, golden.tradingDaysPerYear)
    const formulaPath = buildFormulaPath(rows, {
      deltaSlope: 0.3,
      tradingDaysPerYear: golden.tradingDaysPerYear,
      marketMode: 'adaptive-prefix',
      deltaMode: 'pade-legacy',
    })
    const latestMarket = marketPath.at(-1)
    const latestCost = costPath.at(-1)
    const latestFormula = formulaPath.at(-1)
    const july2 = formulaPath.find((point) => point.date === '2026-07-02')

    it('显式 legacy 模式锁定同一历史模型版本与 SHA-256 摘要', () => {
      expect(rows).toHaveLength(golden.rows)
      for (const point of [latestMarket, latestCost]) {
        expect(point.modelVersion).toBe(LEGACY_MARKET_MODEL_VERSION)
        expect(point.modelContext).toEqual({
          windowSpec: {
            ...golden.latestWindow,
            mode: 'adaptive-prefix',
            visiblePrefixRows: golden.rows,
            futureRowsUsed: false,
          },
          deltaAnchorSource: 'adaptive-prefix-cost-anchor',
          tradingDaysPerYear: golden.tradingDaysPerYear,
          observationDate: golden.latestDate,
        })
      }
      expect(roundCost(latestMarket)).toEqual(golden.latestCost)
      expect(roundCostPoint(latestCost)).toEqual(golden.latestCost)
      expect({
        horizonSessions: july2.formulaHorizonSessions,
        deltaLower: round(july2.deltaLower),
        deltaUpper: round(july2.deltaUpper),
      }).toEqual({
        horizonSessions: golden.july2.horizonSessions,
        deltaLower: golden.july2.deltaLower,
        deltaUpper: golden.july2.deltaUpper,
      })
      expect({
        horizonSessions: latestFormula.formulaHorizonSessions,
        recoveryFraction: round(latestFormula.recoveryFraction),
        deltaLower: round(latestFormula.deltaLower),
        deltaUpper: round(latestFormula.deltaUpper),
        lpLower: round(latestFormula.lpLowerPrice),
        lpUpper: round(latestFormula.lpUpperPrice),
      }).toEqual({
        horizonSessions: golden.latestFormula.horizonSessions,
        recoveryFraction: golden.latestFormula.recoveryFraction,
        deltaLower: golden.latestFormula.deltaLower,
        deltaUpper: golden.latestFormula.deltaUpper,
        lpLower: golden.latestFormula.lpLower,
        lpUpper: golden.latestFormula.lpUpper,
      })
      expect(deltaCoverage(formulaPath)).toEqual(golden.deltaCoverage)
      expect(formulaPathDigest(formulaPath)).toBe(golden.pathDigest)
    })
  })
}

function roundCost(market) {
  return { anchor: round(market.costAnchor), lower: round(market.costLow), upper: round(market.costHigh) }
}

function roundCostPoint(cost) {
  return { anchor: round(cost.anchor), lower: round(cost.lower), upper: round(cost.upper) }
}

function round(value) {
  return Number(value.toFixed(8))
}

function deltaStateGolden(state) {
  return {
    source: state.source,
    status: state.status,
    inputMode: state.inputMode,
    missingInputs: state.missingInputs,
    blockedReasons: state.blockedReasons,
    isSynthetic: state.isSynthetic,
    modelVersion: state.context.modelVersion,
    deltaAnchorSource: state.context.deltaAnchorSource,
    tradingDaysPerYear: state.context.tradingDaysPerYear,
    observationDate: state.context.observationDate,
    horizonStatus: state.context.horizon.status,
    horizonReason: state.context.horizon.reason ?? null,
    horizonSampleSize: state.context.horizon.meanReversion.sampleSize,
  }
}

function deltaCoverage(path) {
  let validPoints = 0
  let segments = 0
  let previousValid = false
  for (const point of path) {
    const valid = [point.deltaLower, point.deltaCost, point.deltaUpper].every(Number.isFinite)
    if (valid) {
      validPoints += 1
      if (!previousValid) segments += 1
    }
    previousValid = valid
  }
  return { validPoints, segments }
}

function formulaPathV2Digest(path) {
  const projection = path.map((point) => [
    point.date,
    point.modelVersion,
    point.modelContext?.windowSpec?.cost,
    point.modelContext?.windowSpec?.recent,
    point.modelContext?.windowSpec?.vol,
    point.modelContext?.windowSpec?.visiblePrefixRows,
    canonicalNumberOrNull(point.modelContext?.bandAnchor),
    canonicalNumberOrNull(point.modelContext?.volatility?.value),
    point.modelContext?.volatility?.source,
    canonicalNumberOrNull(point.modelContext?.deltaSlope?.value),
    point.modelContext?.deltaSlope?.source,
    point.modelContext?.formulaHorizon?.mode,
    point.modelContext?.formulaHorizon?.status,
    canonicalNumberOrNull(point.modelContext?.formulaHorizon?.sessions),
    point.modelContext?.formulaHorizon?.side,
    canonicalNumberOrNull(point.modelContext?.formulaHorizon?.cycleStartPrice),
    canonicalNumberOrNull(point.modelContext?.formulaHorizon?.targetPrice),
    point.modelContext?.formulaHorizon?.targetSource,
    canonicalNumberOrNull(point.costAnchor),
    canonicalNumberOrNull(point.costLower),
    canonicalNumberOrNull(point.costUpper),
    canonicalNumberOrNull(point.deltaLower),
    canonicalNumberOrNull(point.deltaCost),
    canonicalNumberOrNull(point.deltaUpper),
    canonicalNumberOrNull(point.deltaShortLower),
    canonicalNumberOrNull(point.deltaShortUpper),
    point.fieldStates?.deltaUpper?.status,
    (point.fieldStates?.deltaUpper?.blockedReasons ?? []).join(','),
  ])
  return createHash('sha256').update(JSON.stringify(projection)).digest('hex')
}

function formulaPathDigest(path) {
  const projection = path.map((point) => [
    point.date,
    point.modelVersion,
    point.modelContext?.windowSpec?.cost,
    point.modelContext?.windowSpec?.recent,
    point.modelContext?.windowSpec?.vol,
    point.modelContext?.windowSpec?.visiblePrefixRows,
    canonicalNumberOrNull(point.modelContext?.bandAnchor),
    canonicalNumberOrNull(point.modelContext?.volatility?.value),
    point.modelContext?.volatility?.source,
    canonicalNumberOrNull(point.modelContext?.deltaSlope?.value),
    point.modelContext?.deltaSlope?.source,
    point.modelContext?.formulaHorizon?.mode,
    point.modelContext?.formulaHorizon?.status,
    canonicalNumberOrNull(point.modelContext?.formulaHorizon?.sessions),
    point.modelContext?.formulaHorizon?.side,
    canonicalNumberOrNull(point.modelContext?.formulaHorizon?.cycleStartPrice),
    canonicalNumberOrNull(point.modelContext?.formulaHorizon?.targetPrice),
    point.modelContext?.formulaHorizon?.targetSource,
    canonicalNumberOrNull(point.costAnchor),
    canonicalNumberOrNull(point.costLower),
    canonicalNumberOrNull(point.costUpper),
    canonicalNumberOrNull(point.deltaLower),
    canonicalNumberOrNull(point.deltaCost),
    canonicalNumberOrNull(point.deltaUpper),
    point.fieldStates?.deltaUpper?.status,
    (point.fieldStates?.deltaUpper?.blockedReasons ?? []).join(','),
  ])
  return createHash('sha256').update(JSON.stringify(projection)).digest('hex')
}

function canonicalNumberOrNull(value) {
  if (!Number.isFinite(value)) return null
  // Golden 摘要锁 10 位有效数字的模型语义，不锁 CPU/libm 相关的 IEEE-754 尾数。
  return (Object.is(value, -0) ? 0 : value).toPrecision(10)
}
