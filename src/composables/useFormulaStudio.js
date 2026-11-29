import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import { loadMarketCsv } from '../data/generated/market-csv-index.js'
import {
  buildFormulaStudioPlayback,
  buildFormulaStudioSurface,
  buildFormulaStudioWoodbury,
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

const DEFAULT_CAMERA = Object.freeze({
  yaw: -0.62,
  pitch: 0.52,
  zoom: 1.05,
})

export function useFormulaStudio(lab) {
  const universeCache = new Map()
  const peerUniverse = shallowRef([])

  const playbackCursor = ref(0)
  const playing = ref(false)
  const speed = ref(4)
  const surfaceMode = ref('value')
  const hoverCoords = ref(null)
  const camera = reactive({ ...DEFAULT_CAMERA })
  const tuning = reactive({ ...DEFAULT_TUNING })
  let playTimer = null
  let universeTicket = 0

  function clampCursor(idx, len) {
    if (!Number.isFinite(len) || len <= 0) return 0
    const raw = Number.isFinite(idx) ? Math.floor(idx) : len - 1
    return Math.max(0, Math.min(len - 1, raw))
  }

  watch(
    [() => lab.sourceKey, () => lab.rows.length, () => lab.cursor],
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
    [() => lab.source?.symbol, () => lab.activeInterval],
    ([sym, interval]) => {
      loadPeerUniverse(sym || 'BTCUSDT', interval || '15m')
    },
    { immediate: true },
  )

  const playback = computed(() =>
    buildFormulaStudioPlayback({
      rows: lab.rows,
      barsPerYear: lab.effectiveBarsPerYear,
      interval: lab.activeInterval,
      sample: lab.source,
      targetQuantile: tuning.targetQuantile,
      feeRate: Number.isFinite(lab.input?.replayFeeRate) ? lab.input.replayFeeRate : 0.001,
      arbFriction: tuning.arbFriction,
      rebalanceCost: tuning.rebalanceCost,
      fundingRate: lab.effectiveInput?.fundingRate ?? null,
      perpTwap: lab.effectiveInput?.perpTwap ?? null,
      spotTwap: lab.effectiveInput?.spotTwap ?? null,
    }),
  )

  const activeBarIndex = computed(() => clampCursor(playbackCursor.value, playback.value.frames.length))
  const activeFrame = computed(() => playback.value.frames[activeBarIndex.value] ?? null)

  const baseCrowding = computed(() => {
    const fr = lab.effectiveInput?.fundingRate
    if (Number.isFinite(fr)) return fr
    const perp = lab.effectiveInput?.perpTwap
    const spot = lab.effectiveInput?.spotTwap
    return perp > 0 && spot > 0 ? perp / spot - 1 : 0
  })

  const surface3d = computed(() => {
    if (!activeFrame.value || !(playback.value.annualBars > 0)) return null
    return buildFormulaStudioSurface({
      frame: activeFrame.value,
      annualBars: playback.value.annualBars,
      ivDelta: tuning.ivDelta,
      slopeDelta: tuning.slopeDelta,
      horizonDelta: tuning.horizonDelta,
      arbFriction: tuning.arbFriction,
      rebalanceCost: tuning.rebalanceCost,
      fundingCrowding: baseCrowding.value + tuning.fundingCrowdingDelta,
    })
  })

  const baseline = computed(() => {
    const frame = activeFrame.value
    const s = surface3d.value
    if (!frame || !s) return null
    return {
      date: frame.date,
      markPrice: frame.markPrice,
      anchorPrice: frame.anchorPrice,
      macroAnchor: frame.macroAnchor,
      utc24hVwap: frame.utc24hVwap,
      funding8hVwap: frame.funding8hVwap,
      annualVol: s.effectiveIv,
      rawAnnualVol: frame.annualVol,
      deltaSlope: s.effectiveSlope,
      horizonBars: s.effectiveHorizon,
      rawHorizonBars: frame.horizonBars,
      bandLower: s.deltaBand.long.low,
      bandCost: s.deltaBand.long.cost,
      bandUpper: s.deltaBand.long.high,
      ratio: s.deltaBand.longRatio,
      wave: s.deltaBand.wave,
      waveClamped: s.waveClamped,
      targetQuantile: frame.targetQuantile,
      arCoefficient: frame.arCoefficient,
      halfLifeBars: frame.halfLifeBars,
      isMonotonicDecay: frame.isMonotonicDecay,
      zScore: frame.zScore,
      valueAtMark: s.valueAtMark,
      slopeAtMark: s.slopeAtMark,
      curvatureAtMark: s.curvatureAtMark?.curvature ?? frame.curvature,
      bleedPerBar: s.curvatureAtMark?.bleedPerBar ?? frame.bleedPerBar,
      effectiveBleedPerBar: s.curvatureAtMark?.effectiveBleedPerBar ?? frame.effectiveBleedPerBar,
      hysteresisBuffer: s.curvatureAtMark?.hysteresisBuffer ?? frame.hysteresisBuffer,
      sessionLabel: frame.displaySessionLabel,
      lpMode: frame.lpMode,
    }
  })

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

  const woodbury = computed(() => {
    const sym = lab.source?.symbol || 'BTCUSDT'
    const universe = [{ symbol: sym, rows: lab.rows }, ...peerUniverse.value.filter((p) => p.symbol !== sym)]
    return buildFormulaStudioWoodbury({
      universe,
      rows: lab.rows,
      activeSymbol: sym,
      cursor: activeBarIndex.value,
    })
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
    if (!coords) {
      hoverCoords.value = null
      return
    }
    hoverCoords.value = { hIndex: coords.hIndex, pIndex: coords.pIndex }
  }

  function setSurfaceMode(mode) {
    if (['value', 'curvature', 'sqrt-linear'].includes(mode)) surfaceMode.value = mode
  }

  onBeforeUnmount(() => {
    stopPlaying()
  })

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
      if (!res?.ok) continue
      const text = await res.text()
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
