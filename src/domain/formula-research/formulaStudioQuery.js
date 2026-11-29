import { buildFormulaStudioPlayback, resolveStudioAnnualBarsAndInterval } from './formulaStudioPlayback.js'
import { buildFormulaStudioSurface } from './formulaStudioSurface.js'
import { buildFormulaStudioWoodbury } from './formulaStudioWoodbury.js'

export { buildFormulaStudioPlayback, buildFormulaStudioSurface, buildFormulaStudioWoodbury }

/**
 * Unified pure domain query for the Standalone 3D & Animated Formula Studio (?view=formula-studio).
 * Strictly pure, causal on playbackFrames, and free of Vue/DOM/fetch dependencies.
 */
export function buildFormulaStudioState({
  rows,
  tradingDaysPerYear = null,
  barsPerYear = null,
  interval = null,
  sample = null,
  cursor = null,
  targetQuantile = 0.68,
  ivDelta = 0,
  slopeDelta = 0,
  horizonDelta = 0,
  feeRate = 0.001,
  arbFriction = 0,
  rebalanceCost = 0,
  fundingRate = null,
  perpTwap = null,
  spotTwap = null,
  fundingCrowdingDelta = 0,
  universe = null,
} = {}) {
  const meta = resolveStudioAnnualBarsAndInterval({ rows, interval, barsPerYear, tradingDaysPerYear, sample })
  if (!Array.isArray(rows) || rows.length < 5 || !(meta.annualBars > 0)) {
    return {
      status: 'insufficient',
      activeBarIndex: 0,
      totalBars: Array.isArray(rows) ? rows.length : 0,
      barsPerYear: meta.annualBars,
      interval: meta.interval,
      baseline: null,
      surface3d: null,
      playbackFrames: [],
      woodbury: buildFormulaStudioWoodbury({ universe: null, rows: null }),
    }
  }

  const playback = buildFormulaStudioPlayback({
    rows,
    tradingDaysPerYear,
    barsPerYear,
    interval,
    sample,
    targetQuantile,
    feeRate,
    arbFriction,
    rebalanceCost,
    fundingRate,
    perpTwap,
    spotTwap,
  })
  if (playback.status !== 'ready' || !playback.frames.length) {
    return {
      status: 'insufficient',
      activeBarIndex: 0,
      totalBars: rows.length,
      barsPerYear: playback.annualBars,
      interval: playback.interval,
      baseline: null,
      surface3d: null,
      playbackFrames: [],
      woodbury: buildFormulaStudioWoodbury({ universe: null, rows: null }),
    }
  }

  const rawCursor = Number.isFinite(cursor) ? Math.floor(cursor) : rows.length - 1
  const activeBarIndex = Math.max(0, Math.min(playback.frames.length - 1, rawCursor))
  const frame = playback.frames[activeBarIndex]
  const baseCrowding = Number.isFinite(fundingRate)
    ? fundingRate
    : perpTwap > 0 && spotTwap > 0
      ? perpTwap / spotTwap - 1
      : 0
  const fundingCrowding = baseCrowding + (Number.isFinite(fundingCrowdingDelta) ? fundingCrowdingDelta : 0)

  const surface3d = buildFormulaStudioSurface({
    frame,
    annualBars: playback.annualBars,
    ivDelta,
    slopeDelta,
    horizonDelta,
    arbFriction,
    rebalanceCost,
    fundingCrowding,
  })

  const woodbury = buildFormulaStudioWoodbury({
    universe,
    rows,
    activeSymbol: sample?.symbol ?? null,
    cursor: activeBarIndex,
  })

  return {
    status: 'ready',
    activeBarIndex,
    totalBars: playback.frames.length,
    barsPerYear: playback.annualBars,
    interval: playback.interval,
    baseline: {
      date: frame.date,
      markPrice: frame.markPrice,
      anchorPrice: frame.anchorPrice,
      macroAnchor: frame.macroAnchor,
      utc24hVwap: frame.utc24hVwap,
      funding8hVwap: frame.funding8hVwap,
      annualVol: surface3d?.effectiveIv ?? frame.annualVol,
      rawAnnualVol: frame.annualVol,
      deltaSlope: surface3d?.effectiveSlope ?? 0.5,
      horizonBars: surface3d?.effectiveHorizon ?? frame.horizonBars,
      rawHorizonBars: frame.horizonBars,
      bandLower: surface3d?.deltaBand?.long?.low ?? frame.bandLower,
      bandCost: surface3d?.deltaBand?.long?.cost ?? frame.bandCost,
      bandUpper: surface3d?.deltaBand?.long?.high ?? frame.bandUpper,
      ratio: surface3d?.deltaBand?.longRatio ?? null,
      wave: surface3d?.deltaBand?.wave ?? frame.wave,
      waveClamped: Boolean(surface3d?.waveClamped),
      targetQuantile: frame.targetQuantile,
      arCoefficient: frame.arCoefficient,
      halfLifeBars: frame.halfLifeBars,
      isMonotonicDecay: frame.isMonotonicDecay,
      zScore: frame.zScore,
      valueAtMark: surface3d?.valueAtMark ?? null,
      slopeAtMark: surface3d?.slopeAtMark ?? null,
      curvatureAtMark: surface3d?.curvatureAtMark?.curvature ?? frame.curvature,
      bleedPerBar: surface3d?.curvatureAtMark?.bleedPerBar ?? frame.bleedPerBar,
      effectiveBleedPerBar: surface3d?.curvatureAtMark?.effectiveBleedPerBar ?? frame.effectiveBleedPerBar,
      hysteresisBuffer: surface3d?.curvatureAtMark?.hysteresisBuffer ?? frame.hysteresisBuffer,
      sessionLabel: frame.displaySessionLabel,
      lpMode: frame.lpMode,
    },
    surface3d,
    playbackFrames: playback.frames,
    woodbury,
  }
}
