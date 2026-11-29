import { persistedReactive } from './usePersisted.js'

/**
 * 主图 v2 叠加项开关，持久化到 localStorage
 */
const DEFAULTS = {
  priceBands: true,
  greeksPane: false,
  lpPane: false,
  carryPane: false,
  executionMarkers: true,
  researchMarkers: true,
  costBand: true,
  impactReferenceMap: true,
  entryLine: true,
  volBand: true,
  lpBand: true,
  sessionVwap: true,
  funding8hVwap: true,
  makerLadder: true,
  resonanceOverlay: true,
  volume: true,
  replayMarkers: true,
  replayMarkerLabels: false,
  currentDecision: true,
  equityPane: false,
  stockChipProfile: true,
}

const STORAGE_KEY = 'lab.chartOverlays.v14'
const LEGACY_KEYS = [
  'lab.chartOverlays.v13',
  'lab.chartOverlays.v12',
  'lab.chartOverlays.v11',
  'lab.chartOverlays.v9',
  'lab.chartOverlays.v8',
  'lab.chartOverlays.v6',
]

export function useChartOverlays() {
  migrateChartOverlayState()
  return persistedReactive(STORAGE_KEY, DEFAULTS)
}

export const CHART_OVERLAY_DEFAULTS = DEFAULTS

function migrateChartOverlayState() {
  if (typeof window === 'undefined' || !window.localStorage) return
  if (window.localStorage.getItem(STORAGE_KEY)) return
  const legacyEntry = LEGACY_KEYS.map((key) => ({ key, value: safeRead(key) })).find(
    (entry) => entry.value && typeof entry.value === 'object',
  )
  if (!legacyEntry) return
  const legacy = legacyEntry.value
  const next = { ...DEFAULTS }
  for (const key of Object.keys(DEFAULTS)) {
    if (key in legacy) next[key] = Boolean(legacy[key])
  }
  next.lpBand = true
  if (legacyEntry.key === 'lab.chartOverlays.v11') next.stockChipProfile = true
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
}

function safeRead(key) {
  try {
    return JSON.parse(window.localStorage.getItem(key))
  } catch {
    return null
  }
}
