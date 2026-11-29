import { parseBarDateMs } from './barDate.js'
import { normalizeInterval, resolveBarsPerDay } from './tdpy.js'

const DAY_MS = 86400000
const FUNDING_PERIOD_MS = 28800000
const MS_PER_MINUTE = 60000
const MS_PER_HOUR = 3600000

export const UTC_SESSION_WINDOWS = Object.freeze({
  asia: Object.freeze({ id: 'asia', label: '亚盘', startMinute: 0, endMinute: 480, utcRange: '00:00–08:00' }),
  europe: Object.freeze({ id: 'europe', label: '欧盘', startMinute: 480, endMinute: 810, utcRange: '08:00–13:30' }),
  us: Object.freeze({ id: 'us', label: '美盘', startMinute: 810, endMinute: 1260, utcRange: '13:30–21:00' }),
  offPeak: Object.freeze({
    id: 'off-peak',
    label: '盘间过渡',
    startMinute: 1260,
    endMinute: 1440,
    utcRange: '21:00–24:00',
  }),
  euUsOverlap: Object.freeze({
    id: 'eu-us-overlap',
    label: '欧美重叠',
    startMinute: 780,
    endMinute: 1020,
    utcRange: '13:00–17:00',
  }),
})

export function resolveRowTimestampMs(row) {
  if (Number.isFinite(row?.timestamp)) return row.timestamp
  const parsed = parseBarDateMs(row?.date)
  return Number.isFinite(parsed) ? parsed : null
}

export function resolveIntradaySlotSpec(rows, options = {}) {
  const explicitInterval =
    options?.interval !== undefined && options?.interval !== null ? normalizeInterval(options.interval) : null
  const inferredInterval = explicitInterval ?? inferIntervalFromRows(rows)
  const interval = inferredInterval ?? '1d'
  const dayMeta = resolveBarsPerDay({ basis: 'crypto', interval })
  const isIntraday = interval !== '1d' && Number.isFinite(dayMeta?.intervalMinutes) && dayMeta.intervalMinutes < 1440
  const intervalMinutes = isIntraday ? dayMeta.intervalMinutes : 1440
  const slotsPerDay = isIntraday ? Math.max(1, Math.floor(1440 / intervalMinutes)) : 1
  return {
    interval,
    isIntraday,
    intervalMinutes,
    slotsPerDay,
  }
}

export function classifyUtcSession(timestampMs, { isIntraday = true, intervalMinutes = 15, slotsPerDay = null } = {}) {
  if (!Number.isFinite(timestampMs)) {
    return {
      utcSlot: 0,
      utcMinutes: 0,
      sessionId: 'unknown',
      sessionLabel: '未知时段',
      overlapLabel: null,
      displaySessionLabel: '未知时段',
      isAsia: false,
      isEurope: false,
      isUs: false,
      isEuUsOverlap: false,
      isOffPeak: false,
      utcDayIndex: null,
      funding8hIndex: null,
      hoursToNextFundingSettlement: null,
    }
  }

  const utcDayIndex = Math.floor(timestampMs / DAY_MS)
  const funding8hIndex = Math.floor(timestampMs / FUNDING_PERIOD_MS)
  const hoursToNextFundingSettlement = ((funding8hIndex + 1) * FUNDING_PERIOD_MS - timestampMs) / MS_PER_HOUR

  if (!isIntraday) {
    return {
      utcSlot: 0,
      utcMinutes: 0,
      sessionId: 'daily',
      sessionLabel: '日线全天',
      overlapLabel: null,
      displaySessionLabel: '日线全天',
      isAsia: false,
      isEurope: false,
      isUs: false,
      isEuUsOverlap: false,
      isOffPeak: false,
      utcDayIndex,
      funding8hIndex,
      hoursToNextFundingSettlement: 8,
    }
  }

  const dayOffsetMs = ((timestampMs % DAY_MS) + DAY_MS) % DAY_MS
  const utcMinutes = Math.floor(dayOffsetMs / MS_PER_MINUTE)
  const safeMinutes = Math.max(1, Math.floor(Number(intervalMinutes) || 15))
  const safeSlots = Math.max(1, Math.floor(Number(slotsPerDay) || Math.floor(1440 / safeMinutes) || 1))
  const utcSlot = Math.floor(utcMinutes / safeMinutes) % safeSlots

  const isAsia = utcMinutes >= UTC_SESSION_WINDOWS.asia.startMinute && utcMinutes < UTC_SESSION_WINDOWS.asia.endMinute
  const isEurope =
    utcMinutes >= UTC_SESSION_WINDOWS.europe.startMinute && utcMinutes < UTC_SESSION_WINDOWS.europe.endMinute
  const isUs = utcMinutes >= UTC_SESSION_WINDOWS.us.startMinute && utcMinutes < UTC_SESSION_WINDOWS.us.endMinute
  const isOffPeak = utcMinutes >= UTC_SESSION_WINDOWS.offPeak.startMinute
  const isEuUsOverlap =
    utcMinutes >= UTC_SESSION_WINDOWS.euUsOverlap.startMinute && utcMinutes < UTC_SESSION_WINDOWS.euUsOverlap.endMinute

  const sessionId = isAsia ? 'asia' : isEurope ? 'europe' : isUs ? 'us' : 'off-peak'
  const sessionLabel = isAsia
    ? UTC_SESSION_WINDOWS.asia.label
    : isEurope
      ? UTC_SESSION_WINDOWS.europe.label
      : isUs
        ? UTC_SESSION_WINDOWS.us.label
        : UTC_SESSION_WINDOWS.offPeak.label
  const overlapLabel = isEuUsOverlap ? UTC_SESSION_WINDOWS.euUsOverlap.label : null
  return {
    utcSlot,
    utcMinutes,
    sessionId,
    sessionLabel,
    overlapLabel,
    displaySessionLabel: overlapLabel ?? sessionLabel,
    isAsia,
    isEurope,
    isUs,
    isEuUsOverlap,
    isOffPeak,
    utcDayIndex,
    funding8hIndex,
    hoursToNextFundingSettlement,
  }
}

const DIURNAL_PRIOR_SHRINKAGE_WEIGHT = 3

export function createCausalDiurnalNormalizer(slotsPerDay, { atrWindow = 14, barsPerYear = 35040 } = {}) {
  const safeSlots = Math.max(1, Math.floor(Number(slotsPerDay) || 1))
  const safeAtrWindow = Math.max(2, Math.floor(Number(atrWindow) || 14))
  const safeAnnualBars = Number.isFinite(barsPerYear) && barsPerYear > 0 ? barsPerYear : 0

  const slotVolSum = new Float64Array(safeSlots)
  const slotTrPctSum = new Float64Array(safeSlots)
  const slotEnergySum = new Float64Array(safeSlots)
  const slotCount = new Int32Array(safeSlots)

  let globalVolSum = 0
  let globalTrPctSum = 0
  let globalEnergySum = 0
  let globalCount = 0

  const deseasonalizedTrWindow = []
  const deseasonalizedEnergyWindow = []

  return {
    step(row, prevRow, utcSlot) {
      const slot = ((Math.floor(Number(utcSlot) || 0) % safeSlots) + safeSlots) % safeSlots
      const close = Number(row?.close) > 0 ? Number(row.close) : 0
      const open = Number(row?.open) > 0 ? Number(row.open) : close
      const rawHigh = Number(row?.high)
      const rawLow = Number(row?.low)
      const high = Number.isFinite(rawHigh) ? Math.max(rawHigh, open, close) : Math.max(open, close)
      const low = Number.isFinite(rawLow) && rawLow > 0 ? Math.min(rawLow, open, close) : Math.min(open, close)
      const volume = Number.isFinite(row?.volume) && row.volume > 0 ? row.volume : 0
      const prevClose = Number(prevRow?.close) > 0 ? Number(prevRow.close) : null

      const tr = prevClose
        ? Math.max(high - low, Math.abs(high - prevClose), Math.abs(low - prevClose))
        : Math.max(0, high - low)
      const trPct = close > 0 ? tr / close : 0
      const hasReturn = prevClose !== null && close > 0
      const oRet = prevClose && open > 0 ? Math.log(open / prevClose) : 0
      const cRet = open > 0 && close > 0 ? Math.log(close / open) : 0
      const u = open > 0 && high > 0 ? Math.log(high / open) : 0
      const d = open > 0 && low > 0 ? Math.log(low / open) : 0
      const rs = Math.max(0, u * (u - cRet) + d * (d - cRet))
      const barEnergy = (prevClose ? oRet * oRet : 0) + 0.34 * cRet * cRet + 0.66 * rs

      // Strictly read < t prefix baselines BEFORE mutating any accumulator
      const priorSlotCount = slotCount[slot]
      const slotMeanVol =
        priorSlotCount > 0 ? slotVolSum[slot] / priorSlotCount : globalCount > 0 ? globalVolSum / globalCount : null
      const slotMeanTrPct =
        priorSlotCount > 0 ? slotTrPctSum[slot] / priorSlotCount : globalCount > 0 ? globalTrPctSum / globalCount : null
      const slotMeanEnergy =
        priorSlotCount > 0
          ? slotEnergySum[slot] / priorSlotCount
          : globalCount > 0
            ? globalEnergySum / globalCount
            : null
      const globalMeanTrPct = globalCount > 0 ? globalTrPctSum / globalCount : null
      const globalMeanEnergy = globalCount > 0 ? globalEnergySum / globalCount : null

      const slotVolumeRatio = slotMeanVol > 0 ? volume / slotMeanVol : volume > 0 ? 1 : 0
      const deseasonalizedTrRatio = slotMeanTrPct > 0 ? trPct / slotMeanTrPct : 1
      const shrunkSlotTrPct =
        priorSlotCount > 0 && globalMeanTrPct > 0
          ? (slotTrPctSum[slot] + DIURNAL_PRIOR_SHRINKAGE_WEIGHT * globalMeanTrPct) /
            (priorSlotCount + DIURNAL_PRIOR_SHRINKAGE_WEIGHT)
          : slotMeanTrPct
      const trSeasonFactor = shrunkSlotTrPct > 0 && globalMeanTrPct > 0 ? shrunkSlotTrPct / globalMeanTrPct : 1
      const deseasonalizedTr = tr / trSeasonFactor

      deseasonalizedTrWindow.push(deseasonalizedTr)
      if (deseasonalizedTrWindow.length > safeAtrWindow) deseasonalizedTrWindow.shift()
      const deseasonalizedAtr =
        deseasonalizedTrWindow.reduce((sum, value) => sum + value, 0) / deseasonalizedTrWindow.length
      const deseasonalizedAtrPct = close > 0 ? deseasonalizedAtr / close : 0

      const shrunkSlotEnergy =
        priorSlotCount > 0 && globalMeanEnergy > 0
          ? (slotEnergySum[slot] + DIURNAL_PRIOR_SHRINKAGE_WEIGHT * globalMeanEnergy) /
            (priorSlotCount + DIURNAL_PRIOR_SHRINKAGE_WEIGHT)
          : slotMeanEnergy
      const varSeasonFactor = shrunkSlotEnergy > 0 && globalMeanEnergy > 0 ? shrunkSlotEnergy / globalMeanEnergy : 1
      if (hasReturn || rs > 0) {
        deseasonalizedEnergyWindow.push(barEnergy / varSeasonFactor)
        if (deseasonalizedEnergyWindow.length > safeAtrWindow) deseasonalizedEnergyWindow.shift()
      }
      const meanDeseasonalizedEnergy =
        deseasonalizedEnergyWindow.length >= 2
          ? deseasonalizedEnergyWindow.reduce((sum, value) => sum + value, 0) / deseasonalizedEnergyWindow.length
          : 0
      const deseasonalizedVolatility =
        safeAnnualBars > 0 && deseasonalizedEnergyWindow.length >= 2
          ? Math.sqrt(Math.max(0, meanDeseasonalizedEnergy) * safeAnnualBars)
          : 0

      const diurnalWarmup = priorSlotCount === 0
      const normalizationBasis =
        priorSlotCount > 0
          ? 'causal-same-slot-prefix'
          : globalCount > 0
            ? 'causal-global-prefix-warmup'
            : 'initial-bar-warmup'

      // Strictly update accumulators AFTER computing bar t outputs
      slotVolSum[slot] += volume
      slotTrPctSum[slot] += trPct
      slotEnergySum[slot] += barEnergy
      slotCount[slot] += 1

      globalVolSum += volume
      globalTrPctSum += trPct
      globalEnergySum += barEnergy
      globalCount += 1

      return {
        slotVolumeRatio,
        deseasonalizedTrRatio,
        deseasonalizedAtr,
        deseasonalizedAtrPct,
        deseasonalizedVolatility,
        diurnalWarmup,
        slotSampleCount: priorSlotCount,
        normalizationBasis,
      }
    },
  }
}

function inferIntervalFromRows(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return '1d'
  const deltas = []
  for (let i = 1; i < Math.min(rows.length, 32); i += 1) {
    const prevMs = resolveRowTimestampMs(rows[i - 1])
    const currMs = resolveRowTimestampMs(rows[i])
    if (Number.isFinite(prevMs) && Number.isFinite(currMs) && currMs > prevMs) {
      deltas.push(Math.round((currMs - prevMs) / MS_PER_MINUTE))
    }
  }
  if (!deltas.length) return '1d'
  deltas.sort((a, b) => a - b)
  const medianMin = deltas[Math.floor(deltas.length / 2)]
  if (medianMin <= 1) return '1m'
  if (medianMin <= 5) return '5m'
  if (medianMin <= 15) return '15m'
  if (medianMin <= 60) return '1h'
  if (medianMin <= 240) return '4h'
  return '1d'
}
