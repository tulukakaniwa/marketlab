import { computed, getCurrentInstance, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { loadMarketCsv } from '../data/generated/market-csv-index.js'
import { FORMULA_PRD_IDS, evaluateAllFormulaPrds } from '../domain/formula-research/formulaPrdCatalog.js'
import {
  STUDIO_SCENE_IDS,
  buildFormulaStudioPlayback,
  buildFormulaStudioSurface,
  buildFormulaStudioWoodbury,
  buildPrdSnapshotFromStudio,
  buildStudioBaseline,
} from '../domain/formula-research/formulaStudioQuery.js'
import { normalizeBinanceKlines, parseCsvText } from '../domain/market-data/ohlcv.js'
import { CRYPTO_MAJOR_SYMBOLS } from '../domain/strategy-planning/portfolioRotationPresets.js'

const DEFAULT_TUNING = Object.freeze({
  ivDelta: 0,
  slopeDelta: 0,
  horizonDelta: 0,
  targetQuantile: 0.68,
  arbFriction: 0,
  rebalanceCost: 0,
  fundingCrowdingDelta: 0,
})

const DEFAULT_CAMERA = Object.freeze({ yaw: -0.62, pitch: 0.52, zoom: 1.05 })

export function useFormulaStudio(lab) {
  const universeCache = new Map()
  const peerUniverse = shallowRef([])

  const playbackCursor = ref(0)
  const playing = ref(false)
  const speed = ref(4)
  const surfaceMode = ref('value')
  const sceneId = ref('spacetime-surface')
  const activeFormulaId = ref('exponential-delta-bands')
  const perspectiveMap = reactive({})
  const sideMode = ref('auto')
  const ledgerMode = ref('cex-perp-mm')
  const cameraProjection = ref('perspective')
  const cameraPreset = ref('oblique')
  const cameraResetNonce = ref(0)
  const hoverCoords = ref(null)
  const camera = reactive({ ...DEFAULT_CAMERA })
  const tuning = reactive({ ...DEFAULT_TUNING })
  let playTimer = null
  let universeTicket = 0

  const resolvedRows = computed(() => (Array.isArray(lab?.rows) ? lab.rows : []))
  const resolvedInterval = computed(() => lab?.activeInterval ?? lab?.interval ?? lab?.source?.interval ?? '15m')
  const resolvedSymbol = computed(() => lab?.source?.symbol ?? lab?.symbol ?? 'BTCUSDT')
  const resolvedBarsPerYear = computed(() => lab?.effectiveBarsPerYear ?? lab?.effectiveTdpy ?? null)

  function clampCursor(idx, len) {
    if (!Number.isFinite(len) || len <= 0) return 0
    const raw = Number.isFinite(idx) ? Math.floor(idx) : len - 1
    return Math.max(0, Math.min(len - 1, raw))
  }

  watch(
    [() => lab?.sourceKey, () => resolvedRows.value.length, () => lab?.cursor],
    ([, len, storeCursor]) => {
      playbackCursor.value = clampCursor(storeCursor, len)
    },
    { immediate: true },
  )

  async function loadPeerUniverse(activeSymbol, interval) {
    const ticket = ++universeTicket
    const symbols = CRYPTO_MAJOR_SYMBOLS.filter((s) => s !== activeSymbol).slice(0, 8)
    const loaded = await Promise.all(
      symbols.map(async (sym) => {
        const rows = await fetchStaticSymbolRows(sym, interval, universeCache)
        return rows.length >= 5 ? { symbol: sym, rows } : null
      }),
    )
    if (ticket !== universeTicket) return
    peerUniverse.value = loaded.filter(Boolean)
  }

  watch(
    [resolvedSymbol, resolvedInterval],
    ([sym, interval]) => {
      loadPeerUniverse(sym || 'BTCUSDT', interval || '15m')
    },
    { immediate: true },
  )

  const playback = computed(() =>
    buildFormulaStudioPlayback({
      rows: resolvedRows.value,
      barsPerYear: resolvedBarsPerYear.value,
      interval: resolvedInterval.value,
      sample: lab?.source ?? null,
      targetQuantile: tuning.targetQuantile,
      feeRate: Number.isFinite(lab?.input?.replayFeeRate) ? lab.input.replayFeeRate : 0.001,
      arbFriction: tuning.arbFriction,
      rebalanceCost: tuning.rebalanceCost,
      fundingRate: lab?.effectiveInput?.fundingRate ?? null,
      perpTwap: lab?.effectiveInput?.perpTwap ?? null,
      spotTwap: lab?.effectiveInput?.spotTwap ?? null,
      ledgerMode: ledgerMode.value,
      sideMode: sideMode.value,
    }),
  )

  const activeBarIndex = computed(() => clampCursor(playbackCursor.value, playback.value.frames.length))
  const activeFrame = computed(() => playback.value.frames[activeBarIndex.value] ?? null)

  const baseCrowding = computed(() => {
    const fr = lab?.effectiveInput?.fundingRate
    if (Number.isFinite(fr)) return fr
    const perp = lab?.effectiveInput?.perpTwap
    const spot = lab?.effectiveInput?.spotTwap
    return perp > 0 && spot > 0 ? perp / spot - 1 : 0
  })

  const woodbury = computed(() => {
    const sym = resolvedSymbol.value || 'BTCUSDT'
    const universe = [{ symbol: sym, rows: resolvedRows.value }, ...peerUniverse.value.filter((p) => p.symbol !== sym)]
    return buildFormulaStudioWoodbury({
      universe,
      rows: resolvedRows.value,
      activeSymbol: sym,
      cursor: activeBarIndex.value,
    })
  })

  const prePrdEvaluations = computed(() => {
    const snap = buildPrdSnapshotFromStudio({
      frame: activeFrame.value,
      woodbury: woodbury.value,
      annualBars: playback.value.annualBars,
      fundingRate: baseCrowding.value + tuning.fundingCrowdingDelta,
    })
    return evaluateAllFormulaPrds(snap, perspectiveMap)
  })

  const surfacePolarity = computed(() => {
    const prd = prePrdEvaluations.value.find((p) => p.id === activeFormulaId.value) ?? prePrdEvaluations.value[0]
    return prd?.activePerspective?.surfacePolarity ?? 1
  })

  const surface3d = computed(() => {
    if (!activeFrame.value || !(playback.value.annualBars > 0)) return null
    return buildFormulaStudioSurface({
      frame: activeFrame.value,
      rows: resolvedRows.value,
      activeBarIndex: activeBarIndex.value,
      annualBars: playback.value.annualBars,
      sceneId: sceneId.value,
      surfacePolarity: surfacePolarity.value,
      sideMode: sideMode.value,
      ivDelta: tuning.ivDelta,
      slopeDelta: tuning.slopeDelta,
      horizonDelta: tuning.horizonDelta,
      arbFriction: tuning.arbFriction,
      rebalanceCost: tuning.rebalanceCost,
      fundingCrowding: baseCrowding.value + tuning.fundingCrowdingDelta,
      feeRate: Number.isFinite(lab?.input?.replayFeeRate) ? lab.input.replayFeeRate : 0.001,
    })
  })

  const prdEvaluations = computed(() => {
    const snap = buildPrdSnapshotFromStudio({
      frame: activeFrame.value,
      surface3d: surface3d.value,
      woodbury: woodbury.value,
      annualBars: playback.value.annualBars,
      fundingRate: baseCrowding.value + tuning.fundingCrowdingDelta,
    })
    return evaluateAllFormulaPrds(snap, perspectiveMap)
  })

  const activePrd = computed(
    () => prdEvaluations.value.find((p) => p.id === activeFormulaId.value) ?? prdEvaluations.value[0] ?? null,
  )

  const baseline = computed(() => buildStudioBaseline({ frame: activeFrame.value, surface3d: surface3d.value }))

  const activeProbe = computed(() => {
    const grid = surface3d.value?.grid
    if (!Array.isArray(grid) || !grid.length) return null
    if (hoverCoords.value) {
      const cell = grid[hoverCoords.value.hIndex]?.[hoverCoords.value.pIndex]
      if (cell) return cell
    }
    const midRow = grid[Math.floor(grid.length / 2)] ?? grid[0]
    return midRow.find((c) => c.inRange && c.curvature < 0) ?? midRow[Math.floor(midRow.length / 2)] ?? null
  })

  function setTuning(field, value) {
    if (!Object.hasOwn(tuning, field)) return
    const num = Number(value)
    if (!Number.isFinite(num)) return
    tuning[field] = num
  }

  function resetTuning() {
    Object.assign(tuning, DEFAULT_TUNING)
  }

  function setPlaybackCursor(idx) {
    playbackCursor.value = clampCursor(idx, playback.value.frames.length)
  }

  function stepPlayback(delta = 1) {
    const len = playback.value.frames.length
    if (len <= 1) return
    if (delta > 0 && activeBarIndex.value >= len - 1) {
      playbackCursor.value = len > 30 ? len - 25 : 0
      return
    }
    if (delta < 0 && activeBarIndex.value <= 0) {
      playbackCursor.value = len - 1
      return
    }
    playbackCursor.value = clampCursor(activeBarIndex.value + delta, len)
  }

  function jumpToLatest() {
    const len = playback.value.frames.length
    if (len > 0) playbackCursor.value = len - 1
  }

  function stopPlaying() {
    playing.value = false
    if (playTimer !== null) {
      clearInterval(playTimer)
      playTimer = null
    }
  }

  function startPlaying() {
    stopPlaying()
    if (playback.value.frames.length <= 1) return
    playing.value = true
    const ms = Math.max(80, Math.round(1000 / Math.max(1, speed.value)))
    playTimer = setInterval(() => {
      if (activeBarIndex.value >= playback.value.frames.length - 1) {
        playbackCursor.value = playback.value.frames.length > 30 ? playback.value.frames.length - 25 : 0
      } else {
        playbackCursor.value = activeBarIndex.value + 1
      }
    }, ms)
  }

  function togglePlaying() {
    if (playing.value) stopPlaying()
    else startPlaying()
  }

  function setSpeed(nextSpeed) {
    const s = Math.max(1, Math.min(20, Number(nextSpeed) || 4))
    speed.value = s
    if (playing.value) startPlaying()
  }

  function setCamera(patch) {
    if (!patch) return
    if (Number.isFinite(patch.yaw)) camera.yaw = patch.yaw
    if (Number.isFinite(patch.pitch)) camera.pitch = Math.max(0.18, Math.min(1.35, patch.pitch))
    if (Number.isFinite(patch.zoom)) camera.zoom = Math.max(0.65, Math.min(2.2, patch.zoom))
  }

  function setHoverCoords(coords) {
    hoverCoords.value = coords ? { hIndex: coords.hIndex, pIndex: coords.pIndex } : null
  }

  function setSurfaceMode(mode) {
    if (['value', 'curvature', 'sqrt-linear'].includes(mode)) surfaceMode.value = mode
  }

  function setSceneId(id) {
    if (STUDIO_SCENE_IDS.includes(id)) {
      sceneId.value = id
      hoverCoords.value = null
    }
  }

  function setActiveFormula(id) {
    if (FORMULA_PRD_IDS.includes(id)) activeFormulaId.value = id
  }

  function setPerspective(formulaId, perspectiveId) {
    if (FORMULA_PRD_IDS.includes(formulaId) && typeof perspectiveId === 'string' && perspectiveId) {
      perspectiveMap[formulaId] = perspectiveId
    }
  }

  function setSideMode(mode) {
    if (['auto', 'buy', 'sell'].includes(mode)) sideMode.value = mode
  }

  function setLedgerMode(mode) {
    if (['cex-perp-mm', 'onchain-v3-hedged'].includes(mode)) ledgerMode.value = mode
  }

  function toggleCameraProjection() {
    cameraProjection.value = cameraProjection.value === 'perspective' ? 'orthographic' : 'perspective'
  }

  function setCameraPreset(preset) {
    if (['oblique', 'top', 'side'].includes(preset)) {
      cameraPreset.value = preset
      cameraResetNonce.value += 1
    }
  }

  function triggerCameraReset() {
    cameraPreset.value = 'oblique'
    cameraProjection.value = 'perspective'
    cameraResetNonce.value += 1
  }

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      stopPlaying()
    })
  }

  return {
    playback,
    activeBarIndex,
    activeFrame,
    surface3d,
    baseline,
    activeProbe,
    woodbury,
    tuning,
    camera,
    surfaceMode,
    sceneId,
    activeFormulaId,
    perspectiveMap,
    prdEvaluations,
    activePrd,
    surfacePolarity,
    sideMode,
    ledgerMode,
    cameraProjection,
    cameraPreset,
    cameraResetNonce,
    playing,
    speed,
    setTuning,
    resetTuning,
    setPlaybackCursor,
    stepPlayback,
    jumpToLatest,
    togglePlaying,
    setSpeed,
    setCamera,
    setHoverCoords,
    setSurfaceMode,
    setSceneId,
    setActiveFormula,
    setPerspective,
    setSideMode,
    setLedgerMode,
    toggleCameraProjection,
    setCameraPreset,
    triggerCameraReset,
  }
}

async function fetchStaticSymbolRows(symbol, interval, cache) {
  const safeInterval = ['5m', '15m', '1h', '4h', '1d'].includes(interval) ? interval : '15m'
  const key = `${symbol}:${safeInterval}`
  if (cache.has(key)) return cache.get(key)

  let rows = []
  if (safeInterval === '1d') {
    const text = await loadMarketCsv(`/data/${symbol.replace('.', '_')}-1d.csv`)
    if (text) rows = parseCsvText(text, { interval: '1d' })
  } else if (typeof fetch === 'function') {
    const candidates = [
      { url: `/data/crypto-intraday/${symbol}-${safeInterval}.json`, intv: safeInterval },
      ...(safeInterval !== '15m' ? [{ url: `/data/crypto-intraday/${symbol}-15m.json`, intv: '15m' }] : []),
    ]
    for (const c of candidates) {
      const res = await fetch(c.url).catch(() => null)
      if (!res?.ok || typeof res.text !== 'function') continue
      const text = await res.text().catch(() => '')
      if (!text) continue
      try {
        const parsed = JSON.parse(text)
        if (Array.isArray(parsed?.bars)) rows = parsed.bars
        else if (Array.isArray(parsed)) rows = normalizeBinanceKlines(parsed, { interval: c.intv })
      } catch {
        rows = parseCsvText(text, { interval: c.intv })
      }
      if (rows.length) break
    }
  }
  if (rows.length) cache.set(key, rows)
  return rows
}
