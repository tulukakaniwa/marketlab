import { computed, getCurrentInstance, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { FORMULA_PRD_IDS, evaluateAllFormulaPrds } from '../domain/formula-research/formulaPrdCatalog.js'
import {
  STRESS_SHOCK_PRESETS,
  STUDIO_SCENE_IDS,
  buildFormulaStudioPlayback,
  buildFormulaStudioSurface,
  buildFormulaStudioWoodbury,
  buildPrdSnapshotFromStudio,
  buildStudioBaseline,
  computeGhostComparison,
  detectPlaybackBookmarks,
  extractOrthogonalSlices,
} from '../domain/formula-research/formulaStudioQuery.js'
import {
  applyGizmoDragToStudioState,
  applyShockPresetToStudio,
  commitStudioBlueprintToLab,
  loadPeerUniverseForStudio,
} from './formulaStudioBlueprintSync.js'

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
  const sceneId = ref('tactical-ballistics')
  const activeFormulaId = ref('exponential-delta-bands')
  const perspectiveMap = reactive({})
  const sideMode = ref('auto')
  const ledgerMode = ref('cex-perp-mm')
  const cameraProjection = ref('perspective')
  const cameraPreset = ref('oblique')
  const cameraResetNonce = ref(0)
  const hoverCoords = ref(null)
  const pinnedCoords = ref(null)
  const ghostSurface = shallowRef(null)
  const stopPriceOverride = ref(null)
  const targetPriceOverride = ref(null)
  const stressJumpSigma = ref(0)
  const activeShockId = ref('none')
  const blueprintSyncBadge = ref('')
  const camera = reactive({ ...DEFAULT_CAMERA })
  const tuning = reactive({ ...DEFAULT_TUNING })
  let playTimer = null
  let universeTicket = 0

  const resolvedRows = computed(() => (Array.isArray(lab?.rows) ? lab.rows : []))
  const resolvedInterval = computed(() => lab?.activeInterval ?? lab?.interval ?? lab?.source?.interval ?? '15m')
  const resolvedSymbol = computed(() => lab?.source?.symbol ?? lab?.symbol ?? 'BTCUSDT')
  const resolvedBarsPerYear = computed(() => lab?.effectiveBarsPerYear ?? lab?.effectiveTdpy ?? null)

  const clampCursor = (idx, len) => {
    if (!Number.isFinite(len) || len <= 0) return 0
    const raw = Number.isFinite(idx) ? Math.floor(idx) : len - 1
    return Math.max(0, Math.min(len - 1, raw))
  }

  watch(
    [() => lab?.sourceKey, () => resolvedRows.value.length, () => lab?.cursor],
    ([, len, storeCursor], [prevKey] = []) => {
      playbackCursor.value = clampCursor(storeCursor, len)
      if (prevKey !== undefined && prevKey !== lab?.sourceKey) {
        stopPriceOverride.value = null
        targetPriceOverride.value = null
        pinnedCoords.value = null
        ghostSurface.value = null
      }
    },
    { immediate: true },
  )

  watch(
    [resolvedSymbol, resolvedInterval],
    ([sym, interval]) => {
      const ticket = ++universeTicket
      loadPeerUniverseForStudio(sym || 'BTCUSDT', interval || '15m', universeCache).then((loaded) => {
        if (ticket === universeTicket) peerUniverse.value = loaded
      })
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

  const bookmarks = computed(() => detectPlaybackBookmarks(playback.value.frames))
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

  const prePrdEvaluations = computed(() =>
    evaluateAllFormulaPrds(
      buildPrdSnapshotFromStudio({
        frame: activeFrame.value,
        woodbury: woodbury.value,
        annualBars: playback.value.annualBars,
        fundingRate: baseCrowding.value + tuning.fundingCrowdingDelta,
      }),
      perspectiveMap,
    ),
  )

  const surfacePolarity = computed(() => {
    const prd = prePrdEvaluations.value.find((p) => p.id === activeFormulaId.value) ?? prePrdEvaluations.value[0]
    return prd?.activePerspective?.surfacePolarity ?? 1
  })

  const surface3d = computed(() => {
    if (!activeFrame.value || !(playback.value.annualBars > 0)) return null
    return buildFormulaStudioSurface({
      frame: activeFrame.value,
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
      stopPriceOverride: stopPriceOverride.value,
      targetPriceOverride: targetPriceOverride.value,
      stressJumpSigma: stressJumpSigma.value,
    })
  })

  const prdEvaluations = computed(() =>
    evaluateAllFormulaPrds(
      buildPrdSnapshotFromStudio({
        frame: activeFrame.value,
        surface3d: surface3d.value,
        woodbury: woodbury.value,
        annualBars: playback.value.annualBars,
        fundingRate: baseCrowding.value + tuning.fundingCrowdingDelta,
      }),
      perspectiveMap,
    ),
  )

  const activePrd = computed(
    () => prdEvaluations.value.find((p) => p.id === activeFormulaId.value) ?? prdEvaluations.value[0] ?? null,
  )
  const baseline = computed(() => buildStudioBaseline({ frame: activeFrame.value, surface3d: surface3d.value }))
  const orthogonalSlices = computed(() =>
    extractOrthogonalSlices(surface3d.value, pinnedCoords.value ?? hoverCoords.value),
  )
  const ghostComparison = computed(() => computeGhostComparison(surface3d.value, ghostSurface.value))

  const activeProbe = computed(() => {
    const grid = surface3d.value?.grid
    if (!Array.isArray(grid) || !grid.length) return null
    const focus = pinnedCoords.value ?? hoverCoords.value
    if (focus && grid[focus.hIndex]?.[focus.pIndex]) return grid[focus.hIndex][focus.pIndex]
    const midRow = grid[Math.floor(grid.length / 2)] ?? grid[0]
    return midRow.find((c) => c.inRange && c.curvature < 0) ?? midRow[Math.floor(midRow.length / 2)] ?? null
  })

  const setTuning = (field, value) => {
    if (Object.hasOwn(tuning, field) && Number.isFinite(Number(value))) tuning[field] = Number(value)
  }
  const resetTuning = () => {
    Object.assign(tuning, DEFAULT_TUNING)
    stopPriceOverride.value = null
    targetPriceOverride.value = null
    stressJumpSigma.value = 0
    activeShockId.value = 'none'
  }
  const dragGizmo = (payload) =>
    applyGizmoDragToStudioState({
      payload,
      activeFrame: activeFrame.value,
      surface3d: surface3d.value,
      annualBars: playback.value.annualBars,
      tuning,
      stopPriceOverride,
      targetPriceOverride,
    })
  const togglePinCoords = (coords) => {
    if (!coords || (pinnedCoords.value?.hIndex === coords.hIndex && pinnedCoords.value?.pIndex === coords.pIndex)) {
      pinnedCoords.value = null
    } else {
      pinnedCoords.value = { hIndex: coords.hIndex, pIndex: coords.pIndex }
    }
  }
  const clearPin = () => {
    pinnedCoords.value = null
  }
  const toggleGhostLock = () => {
    ghostSurface.value = ghostSurface.value ? null : surface3d.value
  }
  const applyShockPreset = (shockId) =>
    applyShockPresetToStudio({ shockId, activeFrame: activeFrame.value, tuning, stressJumpSigma, activeShockId })
  const commitBlueprint = () => {
    const applied = commitStudioBlueprintToLab({ lab, baseline: baseline.value, activeBarIndex: activeBarIndex.value })
    if (applied) blueprintSyncBadge.value = `已写回 Bar #${activeBarIndex.value + 1}`
    return applied
  }

  const setPlaybackCursor = (idx) => {
    playbackCursor.value = clampCursor(idx, playback.value.frames.length)
    stopPriceOverride.value = null
    targetPriceOverride.value = null
  }
  const stepPlayback = (delta = 1) => {
    const len = playback.value.frames.length
    if (len <= 1) return
    stopPriceOverride.value = null
    targetPriceOverride.value = null
    if (delta > 0 && activeBarIndex.value >= len - 1) playbackCursor.value = len > 30 ? len - 25 : 0
    else if (delta < 0 && activeBarIndex.value <= 0) playbackCursor.value = len - 1
    else playbackCursor.value = clampCursor(activeBarIndex.value + delta, len)
  }
  const jumpToLatest = () => {
    if (playback.value.frames.length > 0) setPlaybackCursor(playback.value.frames.length - 1)
  }
  const stopPlaying = () => {
    playing.value = false
    if (playTimer !== null) clearInterval(playTimer)
    playTimer = null
  }
  const startPlaying = () => {
    stopPlaying()
    if (playback.value.frames.length <= 1) return
    playing.value = true
    playTimer = setInterval(
      () => {
        if (activeBarIndex.value >= playback.value.frames.length - 1) {
          playbackCursor.value = playback.value.frames.length > 30 ? playback.value.frames.length - 25 : 0
        } else {
          playbackCursor.value = activeBarIndex.value + 1
        }
      },
      Math.max(80, Math.round(1000 / Math.max(1, speed.value))),
    )
  }
  const togglePlaying = () => (playing.value ? stopPlaying() : startPlaying())
  const setSpeed = (nextSpeed) => {
    speed.value = Math.max(1, Math.min(20, Number(nextSpeed) || 4))
    if (playing.value) startPlaying()
  }
  const setCamera = (patch) => {
    if (!patch) return
    if (Number.isFinite(patch.yaw)) camera.yaw = patch.yaw
    if (Number.isFinite(patch.pitch)) camera.pitch = Math.max(0.18, Math.min(1.35, patch.pitch))
    if (Number.isFinite(patch.zoom)) camera.zoom = Math.max(0.65, Math.min(2.2, patch.zoom))
  }
  const setHoverCoords = (coords) => {
    hoverCoords.value = coords ? { hIndex: coords.hIndex, pIndex: coords.pIndex } : null
  }
  const setSurfaceMode = (mode) => {
    if (['value', 'curvature', 'sqrt-linear'].includes(mode)) surfaceMode.value = mode
  }
  const setSceneId = (id) => {
    if (STUDIO_SCENE_IDS.includes(id)) {
      sceneId.value = id
      hoverCoords.value = null
      pinnedCoords.value = null
      ghostSurface.value = null
    }
  }
  const setActiveFormula = (id) => {
    if (FORMULA_PRD_IDS.includes(id)) activeFormulaId.value = id
  }
  const setPerspective = (formulaId, perspectiveId) => {
    if (FORMULA_PRD_IDS.includes(formulaId) && typeof perspectiveId === 'string' && perspectiveId) {
      perspectiveMap[formulaId] = perspectiveId
    }
  }
  const setSideMode = (mode) => {
    if (['auto', 'buy', 'sell'].includes(mode)) {
      sideMode.value = mode
      stopPriceOverride.value = null
      targetPriceOverride.value = null
    }
  }
  const setLedgerMode = (mode) => {
    if (['cex-perp-mm', 'onchain-v3-hedged'].includes(mode)) ledgerMode.value = mode
  }
  const toggleCameraProjection = () => {
    cameraProjection.value = cameraProjection.value === 'perspective' ? 'orthographic' : 'perspective'
  }
  const setCameraPreset = (preset) => {
    if (['oblique', 'top', 'side'].includes(preset)) {
      cameraPreset.value = preset
      cameraResetNonce.value += 1
    }
  }
  const triggerCameraReset = () => {
    cameraPreset.value = 'oblique'
    cameraProjection.value = 'perspective'
    cameraResetNonce.value += 1
  }

  if (getCurrentInstance()) onBeforeUnmount(() => stopPlaying())

  return {
    playback,
    bookmarks,
    shockPresets: STRESS_SHOCK_PRESETS,
    activeShockId,
    activeBarIndex,
    activeFrame,
    surface3d,
    baseline,
    activeProbe,
    pinnedCoords,
    orthogonalSlices,
    ghostSurface,
    ghostComparison,
    stopPriceOverride,
    targetPriceOverride,
    blueprintSyncBadge,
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
    dragGizmo,
    togglePinCoords,
    clearPin,
    toggleGhostLock,
    applyShockPreset,
    commitBlueprint,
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
