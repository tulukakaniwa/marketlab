import { buildCostPath, buildMarketStatePath } from './cost.js'
import {
  UTC_SESSION_WINDOWS,
  classifyUtcSession,
  createCausalDiurnalNormalizer,
  resolveIntradaySlotSpec,
  resolveRowTimestampMs,
} from './intradaySessions.js'
import { resolveAnnualBarsBasis, resolveBarsPerYear } from './tdpy.js'

export { UTC_SESSION_WINDOWS, classifyUtcSession, resolveIntradaySlotSpec, resolveRowTimestampMs }

const MACRO_BLOCK_SIZE = 64

/**
 * O(N) block-segmented Neumaier compensated 3-tier fractal cost anchor:
 *   wCost = max(5, floor(sqrt(t + 1)))
 *   wRecent = max(3, floor(sqrt(wCost)))
 *   wMacro = min(t + 1, 3 * wCost)
 * Zero Float64 cancellation drift from historical extreme volume spikes.
 */
export function buildFractalMacroAnchorPath(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return []
  const n = rows.length
  const typArr = new Float64Array(n)
  const volArr = new Float64Array(n)
  const pvArr = new Float64Array(n)

  for (let i = 0; i < n; i += 1) {
    const row = rows[i]
    const close = Number(row?.close) > 0 ? Number(row.close) : 0
    const high = Number.isFinite(row?.high) ? row.high : close
    const low = Number.isFinite(row?.low) ? row.low : close
    const typ = (high + low + close) / 3
    const vol = Number.isFinite(row?.volume) && row.volume > 0 ? row.volume : 0
    typArr[i] = typ
    volArr[i] = vol
    pvArr[i] = typ * vol
  }

  const numBlocks = Math.ceil(n / MACRO_BLOCK_SIZE)
  const blockPv = new Float64Array(numBlocks)
  const blockV = new Float64Array(numBlocks)
  const blockP = new Float64Array(numBlocks)
  for (let b = 0; b < numBlocks; b += 1) {
    const bStart = b * MACRO_BLOCK_SIZE
    const bEnd = Math.min(n, bStart + MACRO_BLOCK_SIZE)
    blockPv[b] = neumaierRangeSum(pvArr, bStart, bEnd)
    blockV[b] = neumaierRangeSum(volArr, bStart, bEnd)
    blockP[b] = neumaierRangeSum(typArr, bStart, bEnd)
  }

  const macroAnchors = new Float64Array(n)
  return rows.map((row, t) => {
    const visible = t + 1
    const wCost = Math.max(5, Math.floor(Math.sqrt(visible)))
    const wRecent = Math.max(3, Math.floor(Math.sqrt(wCost)))
    const wMacro = Math.min(visible, 3 * wCost)
    const start = visible - wMacro
    const volSum = segmentedNeumaierSum(volArr, blockV, start, visible)
    const macroAnchor =
      volSum > 0
        ? segmentedNeumaierSum(pvArr, blockPv, start, visible) / volSum
        : segmentedNeumaierSum(typArr, blockP, start, visible) / wMacro
    macroAnchors[t] = macroAnchor
    const lag = Math.min(t, wCost)
    const prevAnchor = t > 0 ? macroAnchors[t - lag] : macroAnchor
    const macroSlope = prevAnchor > 0 ? (macroAnchor - prevAnchor) / prevAnchor : 0
    return {
      index: t,
      date: row?.date ?? null,
      wRecent,
      wCost,
      wMacro,
      macroAnchor,
      macroSlope,
    }
  })
}

function neumaierRangeSum(arr, start, end) {
  let sum = 0
  let comp = 0
  for (let i = start; i < end; i += 1) {
    const x = arr[i]
    const next = sum + x
    comp += Math.abs(sum) >= Math.abs(x) ? sum - next + x : x - next + sum
    sum = next
  }
  return sum + comp
}

function segmentedNeumaierSum(arr, blockSums, start, end) {
  if (start >= end) return 0
  const startBlock = Math.floor(start / MACRO_BLOCK_SIZE)
  const endBlock = Math.floor((end - 1) / MACRO_BLOCK_SIZE)
  if (startBlock === endBlock) {
    return neumaierRangeSum(arr, start, end)
  }
  let sum = 0
  let comp = 0
  const add = (x) => {
    const next = sum + x
    comp += Math.abs(sum) >= Math.abs(x) ? sum - next + x : x - next + sum
    sum = next
  }
  const headEnd = (startBlock + 1) * MACRO_BLOCK_SIZE
  for (let i = start; i < headEnd; i += 1) add(arr[i])
  for (let b = startBlock + 1; b < endBlock; b += 1) add(blockSums[b])
  for (let i = endBlock * MACRO_BLOCK_SIZE; i < end; i += 1) add(arr[i])
  return sum + comp
}

/**
 * Dual-reset Session VWAPs via single-pass online Welford volume-weighted recurrence:
 *   - utc24h: resets at UTC 00:00 (floor(tsMs / 86400000))
 *   - funding8h: resets at 00:00 / 08:00 / 16:00 UTC (floor(tsMs / 28800000))
 */
export function buildDualResetSessionVwapPath(rows, { bandMultiplier = 1 } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return []
  const mult = Number.isFinite(bandMultiplier) && bandMultiplier > 0 ? bandMultiplier : 1
  const utc24hAcc = createSessionVwapAccumulator()
  const funding8hAcc = createSessionVwapAccumulator()

  return rows.map((row, index) => {
    const tsMs = resolveRowTimestampMs(row)
    const close = Number(row?.close) > 0 ? Number(row.close) : 0
    const high = Number.isFinite(row?.high) ? row.high : close
    const low = Number.isFinite(row?.low) ? row.low : close
    const typ = (high + low + close) / 3
    const vol = Number.isFinite(row?.volume) && row.volume > 0 ? row.volume : 0

    const dayKey = tsMs !== null ? Math.floor(tsMs / 86400000) : `row-day-${index}`
    const fundingKey = tsMs !== null ? Math.floor(tsMs / 28800000) : `row-8h-${index}`

    const utc24h = updateSessionVwap(utc24hAcc, dayKey, typ, vol, mult)
    const funding8h = updateSessionVwap(funding8hAcc, fundingKey, typ, vol, mult)

    return {
      index,
      date: row?.date ?? null,
      utc24hVwap: utc24h.vwap,
      utc24hStd: utc24h.std,
      utc24hUpper: utc24h.upper,
      utc24hLower: utc24h.lower,
      utc24hBarCount: utc24h.barCount,
      funding8hVwap: funding8h.vwap,
      funding8hStd: funding8h.std,
      funding8hUpper: funding8h.upper,
      funding8hLower: funding8h.lower,
      funding8hBarCount: funding8h.barCount,
      fundingWindowIndex: tsMs !== null ? fundingKey : null,
    }
  })
}

export function analyzeIntradayMicrostructure(rows, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      status: 'empty',
      modelVersion: 'intraday-microstructure-v1',
      interval: null,
      intervalMinutes: null,
      slotsPerDay: null,
      barsPerYear: null,
      futureRowsUsed: false,
      path: [],
      latest: null,
    }
  }

  const slotSpec = resolveIntradaySlotSpec(rows, options)
  const sampleMeta =
    options.sample ??
    (options.market || options.symbol ? { market: options.market, symbol: options.symbol } : { market: '加密' })
  const resolvedTdpy = resolveBarsPerYear({
    sample: sampleMeta,
    interval: slotSpec.interval,
    tradingDaysPerYear: options.tradingDaysPerYear,
  })
  const hasExplicitBarsPerYear = options.barsPerYear !== undefined && options.barsPerYear !== null
  const explicitAnnualBars = resolveAnnualBarsBasis({ barsPerYear: options.barsPerYear }).barsPerYear
  const effectiveBarsPerYear = hasExplicitBarsPerYear ? explicitAnnualBars : resolvedTdpy.barsPerYear

  const marketMode = options.mode ?? options.marketStates?.[0]?.windowSpec?.mode ?? 'turnover-ewma-invariant'
  const marketStates =
    Array.isArray(options.marketStates) && options.marketStates.length === rows.length
      ? options.marketStates
      : rows.length >= 2 && Number.isFinite(effectiveBarsPerYear) && effectiveBarsPerYear > 0
        ? buildMarketStatePath(rows, { barsPerYear: effectiveBarsPerYear, mode: marketMode })
        : []
  const costFallbackPath =
    marketStates.length === 0 && Number.isFinite(effectiveBarsPerYear) && effectiveBarsPerYear > 0
      ? buildCostPath(rows, { mode: marketMode }, effectiveBarsPerYear)
      : []
  const macroPath =
    marketMode === 'adaptive-prefix'
      ? buildFractalMacroAnchorPath(rows)
      : buildInvariantMacroAnchorPath(rows, {
          halfLifeBars: (options.halfLifeBars ?? 16) * 2,
        })
  const vwapPath = buildDualResetSessionVwapPath(rows, options)
  const normalizer = createCausalDiurnalNormalizer(slotSpec.slotsPerDay, {
    atrWindow: options.atrWindow ?? 14,
    barsPerYear: effectiveBarsPerYear,
  })

  const path = rows.map((row, index) => {
    const tsMs = resolveRowTimestampMs(row)
    const session = classifyUtcSession(tsMs, slotSpec)
    const diurnal = normalizer.step(row, index > 0 ? rows[index - 1] : null, session.utcSlot)
    const market = marketStates[index] ?? null
    const costFallback = costFallbackPath[index] ?? null
    const macro = macroPath[index]
    const vwap = vwapPath[index]
    const close = Number(row?.close) > 0 ? Number(row.close) : 0
    const costAnchor = Number.isFinite(market?.costAnchor)
      ? market.costAnchor
      : Number.isFinite(costFallback?.anchor)
        ? costFallback.anchor
        : macro.macroAnchor
    const costLow = Number.isFinite(market?.costLow)
      ? market.costLow
      : Number.isFinite(costFallback?.lower)
        ? costFallback.lower
        : null
    const costHigh = Number.isFinite(market?.costHigh)
      ? market.costHigh
      : Number.isFinite(costFallback?.upper)
        ? costFallback.upper
        : null
    const atrPercent = Number.isFinite(market?.atrPercent) ? market.atrPercent : diurnal.deseasonalizedAtrPct
    const annualVol = Number.isFinite(market?.annualVol) ? market.annualVol : diurnal.deseasonalizedVolatility
    const regime = classifyMacroRegime({
      close,
      costAnchor,
      costHigh,
      atrPercent,
      annualVol,
      barsPerYear: effectiveBarsPerYear,
      macroAnchor: macro.macroAnchor,
      macroSlope: macro.macroSlope,
    })

    return {
      index,
      date: row?.date ?? null,
      timestamp: tsMs,
      close,
      ...session,
      ...diurnal,
      macroAnchor: macro.macroAnchor,
      macroSlope: macro.macroSlope,
      macroWindowRows: macro.wMacro,
      ...regime,
      ...vwap,
      costAnchor,
      costLow,
      costHigh,
      atrPercent,
      annualVol,
    }
  })

  return {
    status: 'ready',
    modelVersion: 'intraday-microstructure-v1',
    interval: slotSpec.interval,
    intervalMinutes: slotSpec.intervalMinutes,
    slotsPerDay: slotSpec.slotsPerDay,
    barsPerYear: effectiveBarsPerYear,
    futureRowsUsed: false,
    path,
    latest: path.at(-1) ?? null,
  }
}

function classifyMacroRegime({
  close,
  costAnchor,
  costHigh,
  atrPercent,
  annualVol,
  barsPerYear,
  macroAnchor,
  macroSlope,
}) {
  const bandHalfWidth =
    costAnchor > 0 && Number.isFinite(costHigh) && costHigh > costAnchor ? (costHigh - costAnchor) / costAnchor : 0
  const sigmaBar =
    Number.isFinite(annualVol) && annualVol > 0 && Number.isFinite(barsPerYear) && barsPerYear > 0
      ? annualVol / Math.sqrt(barsPerYear)
      : Number.isFinite(atrPercent) && atrPercent > 0
        ? atrPercent
        : 0
  const b = Math.max(bandHalfWidth, sigmaBar)
  const isWaterfall =
    b > 0 &&
    macroAnchor > 0 &&
    costAnchor < macroAnchor &&
    (macroSlope < -b || (close > 0 && close < macroAnchor * (1 - 2 * b)))
  const isUnidirectionalBull =
    !isWaterfall &&
    b > 0 &&
    macroAnchor > 0 &&
    costAnchor > macroAnchor * (1 + 0.25 * b) &&
    macroSlope > 0.5 * b &&
    Number.isFinite(costHigh) &&
    close > costHigh
  const macroTrend = isWaterfall
    ? 'waterfall'
    : isUnidirectionalBull
      ? 'unidirectional-bull'
      : costAnchor >= macroAnchor && macroSlope >= 0
        ? 'bull'
        : costAnchor < macroAnchor && macroSlope < 0
          ? 'bear'
          : 'neutral'
  return {
    macroTrend,
    costBandHalfWidth: b,
    isWaterfall,
    isUnidirectionalBull,
    allowLongDip: !isWaterfall,
    allowShortFade: !isUnidirectionalBull,
  }
}

function createSessionVwapAccumulator() {
  return {
    key: null,
    barCount: 0,
    wSum: 0,
    mean: 0,
    m2: 0,
    equalCount: 0,
    equalMean: 0,
    equalM2: 0,
  }
}

function updateSessionVwap(acc, sessionKey, typicalPrice, volume, bandMultiplier) {
  if (acc.key !== sessionKey) {
    acc.key = sessionKey
    acc.barCount = 0
    acc.wSum = 0
    acc.mean = 0
    acc.m2 = 0
    acc.equalCount = 0
    acc.equalMean = 0
    acc.equalM2 = 0
  }
  acc.barCount += 1
  acc.equalCount += 1
  const eqDelta = typicalPrice - acc.equalMean
  acc.equalMean += eqDelta / acc.equalCount
  acc.equalM2 += eqDelta * (typicalPrice - acc.equalMean)
  if (volume > 0) {
    acc.wSum += volume
    const delta = typicalPrice - acc.mean
    acc.mean += (volume / acc.wSum) * delta
    acc.m2 += volume * delta * (typicalPrice - acc.mean)
  }
  const vwap = acc.wSum > 0 ? acc.mean : acc.equalMean
  const variance = acc.wSum > 0 ? Math.max(0, acc.m2 / acc.wSum) : Math.max(0, acc.equalM2 / acc.equalCount)
  const std = Math.sqrt(variance)
  return {
    vwap,
    std,
    upper: vwap + bandMultiplier * std,
    lower: Math.max(0, vwap - bandMultiplier * std),
    barCount: acc.barCount,
  }
}

export function buildInvariantMacroAnchorPath(rows, { halfLifeBars = 32 } = {}) {
  const hl = Number.isFinite(halfLifeBars) && halfLifeBars > 0 ? halfLifeBars : 32
  const beta = Math.pow(2, -1 / hl)
  const betaSq = beta * beta
  let sW = 0
  let sW2 = 0
  let sWP = 0
  let e1 = 0
  let e2 = 0
  let eP = 0
  const macroAnchors = new Float64Array(rows.length)

  return rows.map((row, t) => {
    const close = Number(row?.close) > 0 ? Number(row.close) : 0
    const high = Number.isFinite(row?.high) ? row.high : close
    const low = Number.isFinite(row?.low) ? row.low : close
    const typ = (high + low + close) / 3
    const vol = Number.isFinite(row?.volume) && row.volume > 0 ? row.volume : 0

    sW = beta * sW + vol
    sW2 = betaSq * sW2 + vol * vol
    sWP = beta * sWP + vol * typ
    e1 = beta * e1 + 1
    e2 = betaSq * e2 + 1
    eP = beta * eP + typ

    const useVol = sW > 0 && sW2 > 0
    const macroAnchor = useVol ? sWP / sW : e1 > 0 ? eP / e1 : typ
    const nEffMacro = useVol ? (sW * sW) / sW2 : e2 > 0 ? (e1 * e1) / e2 : 1
    macroAnchors[t] = macroAnchor

    const baseHalfLife = Math.max(5, Math.round(hl / 2))
    const lag = Math.min(t, baseHalfLife)
    const prevAnchor = t > 0 ? macroAnchors[t - lag] : macroAnchor
    const macroSlope = prevAnchor > 0 ? (macroAnchor - prevAnchor) / prevAnchor : 0

    return {
      index: t,
      date: row?.date ?? null,
      wMacro: Math.max(5, Math.round(nEffMacro)),
      macroAnchor,
      macroSlope,
    }
  })
}
