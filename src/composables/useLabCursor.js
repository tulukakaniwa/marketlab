import { computed, watch } from 'vue'
import { buildMarketStatePath } from '../domain/market-data/cost.js'
import { parseBarDateMs } from '../domain/market-data/barDate.js'
import { persistedReactive } from './usePersisted.js'

export function priceDecimals(value) {
  if (!Number.isFinite(value) || value <= 0) return 2
  if (value >= 100) return 2
  if (value >= 1) return 4
  if (value >= 0.01) return 6
  if (value >= 0.0001) return 8
  return Math.min(12, Math.max(8, Math.ceil(-Math.log10(value)) + 4))
}

export function useLabCursor({ rows, cursor, sourceKey, input, activeRows, effectiveBarsPerYear }) {
  const observationDates = persistedReactive('lab.observationDates.v1', {})
  const observationDate = computed(() => (sourceKey.value ? (observationDates[sourceKey.value] ?? '') : ''))

  watch(rows, (next) => {
    if (!next.length) return
    const savedDate = observationDate.value
    const index = savedDate ? findDateIndex(next, savedDate) : next.length - 1
    setCursorIndex(index)
  })

  function syncInputFromCursor() {
    const currentRows = rows.value.slice(0, cursor.value + 1)
    if (!currentRows.length) return
    const market = buildMarketStatePath(currentRows, effectiveBarsPerYear.value).at(-1)
    if (!market) return
    const digits = priceDecimals(market.markPrice)
    input.entryPrice = round(market.markPrice, digits)
    input.iv = round(market.annualVol, 4)
    input.ivSource = 'historical-realized-scenario'
    input.strikePrice = round(market.markPrice * 1.05, digits)
    if (samePrice(input.perpTwap, market.markPrice) && samePrice(input.spotTwap, market.costAnchor)) {
      input.perpTwap = 0
      input.spotTwap = 0
    }
  }

  function setCursorIndex(index) {
    const currentRows = rows.value
    if (!currentRows.length) return
    const next = clampIndex(index, currentRows.length)
    cursor.value = next
    if (sourceKey.value) observationDates[sourceKey.value] = currentRows[next]?.date ?? ''
    syncInputFromCursor()
  }

  function setObservationDate(date) {
    if (!date) return useLatestObservation()
    if (sourceKey.value) observationDates[sourceKey.value] = date
    if (rows.value.length) setCursorIndex(findDateIndex(rows.value, date))
  }

  function useLatestObservation() {
    if (!rows.value.length) return
    setCursorIndex(rows.value.length - 1)
  }

  function useCursorCloseAsEntry() {
    const close = activeRows.value.at(-1)?.close
    if (Number.isFinite(close) && close > 0) input.entryPrice = round(close, priceDecimals(close))
  }

  return {
    observationDates,
    observationDate,
    syncInputFromCursor,
    setCursorIndex,
    setObservationDate,
    useLatestObservation,
    useCursorCloseAsEntry,
  }
}

function round(value, digits) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : 0
}

function samePrice(left, right) {
  if (!Number.isFinite(left) || !Number.isFinite(right)) return false
  const digits = priceDecimals(right)
  const tol = Math.pow(10, -digits) * 0.5
  return Math.abs(left - round(right, digits)) < tol
}

function clampIndex(index, length) {
  const n = Number(index)
  if (!Number.isFinite(n)) return Math.max(0, length - 1)
  return Math.max(0, Math.min(length - 1, Math.round(n)))
}

function findDateIndex(rows, date) {
  const exact = rows.findIndex((row) => row.date === date)
  if (exact >= 0) return exact
  const targetMs = parseBarDateMs(date)
  if (Number.isFinite(targetMs)) {
    const exactMs = rows.findIndex((row) => parseBarDateMs(row.date) === targetMs)
    if (exactMs >= 0) return exactMs
    const nextMs = rows.findIndex((row) => parseBarDateMs(row.date) > targetMs)
    if (nextMs === -1) return Math.max(0, rows.length - 1)
    return nextMs === 0 ? 0 : nextMs - 1
  }
  const next = rows.findIndex((row) => row.date > date)
  if (next === -1) return Math.max(0, rows.length - 1)
  return next === 0 ? 0 : next - 1
}
