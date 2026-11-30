import { FORMULA_PRD_IDS, evaluateAllFormulaPrds } from './formulaPrdCatalog.js'
import { simulateForwardBallistics } from './formulaStudioBallistics.js'
import { evolveOuBarrierDensityWave } from './formulaStudioOuWaveScene.js'
import { buildFormulaStudioPlayback, resolveStudioAnnualBarsAndInterval } from './formulaStudioPlayback.js'
import { buildFormulaStudioSurface } from './formulaStudioSurface.js'
import {
  STRESS_SHOCK_PRESETS,
  computeGhostComparison,
  computeSurfaceIsoContour,
  detectPlaybackBookmarks,
  extractOrthogonalSlices,
  solveBandGizmoInversion,
} from './formulaStudioTacticalTools.js'
import { buildFormulaStudioWoodbury } from './formulaStudioWoodbury.js'

export {
  STRESS_SHOCK_PRESETS,
  buildFormulaStudioPlayback,
  buildFormulaStudioSurface,
  buildFormulaStudioWoodbury,
  computeGhostComparison,
  computeSurfaceIsoContour,
  detectPlaybackBookmarks,
  evolveOuBarrierDensityWave,
  extractOrthogonalSlices,
  simulateForwardBallistics,
  solveBandGizmoInversion,
}

export const STUDIO_SCENE_IDS = Object.freeze(['tactical-ballistics', 'spacetime-surface', 'ou-barrier-wave'])

export function buildPrdSnapshotFromStudio({
  frame,
  surface3d = null,
  woodbury = null,
  annualBars,
  fundingRate = 0,
} = {}) {
  if (!frame) return {}
  return {
    markPrice: frame.markPrice,
    costAnchor: frame.anchorPrice,
    yangZhangAnnualVol: surface3d?.effectiveIv ?? frame.yangZhangAnnualVol ?? frame.annualVol,
    annualVol: surface3d?.effectiveIv ?? frame.annualVol,
    barsPerYear: annualBars,
    nEff: frame.nEff,
    deltaLow: surface3d?.deltaBand?.long?.low ?? frame.bandLower,
    deltaHigh: surface3d?.deltaBand?.long?.high ?? frame.bandUpper,
    omega: surface3d?.deltaBand?.omega ?? frame.omega,
    bleedPerBar:
      surface3d?.curvatureAtMark?.effectiveBleedRatePerBar ??
      surface3d?.curvatureAtMark?.bleedRatePerBar ??
      frame.effectiveBleedRatePerBar ??
      frame.bleedRatePerBar,
    netCarryPerBar: frame.netCarryPerBar,
    feeCarryPerBar: frame.feeCarryPerBar,
    fundingRate,
    kappaP: frame.kappaPAdj ?? frame.kappaP,
    muA: frame.muA,
    halfLifeBars: frame.halfLifeBars,
    anchorCollapseDetected: frame.anchorCollapseDetected,
    uTargetProb: surface3d?.wallTelemetry?.uTargetProb ?? frame.ouPassage?.uTargetProb ?? null,
    expectedBars: surface3d?.wallTelemetry?.expectedBars ?? frame.ouPassage?.expectedBars ?? null,
    ladderRungs: surface3d?.sqrtLinearization?.rungs ?? frame.ladder?.rungs ?? [],
    woodburyDiagnostics: woodbury,
    woodbury,
    ledgerMode: frame.ledgerMode,
    ledger: frame.ledger,
    activeFrame: frame,
    surface3d,
  }
}

export function buildStudioBaseline({ frame, surface3d } = {}) {
  if (!frame || !surface3d) return null
  return {
    date: frame.date,
    side: surface3d.side ?? frame.side,
    markPrice: frame.markPrice,
    anchorPrice: frame.anchorPrice,
    nEff: frame.nEff,
    macroAnchor: frame.macroAnchor,
    utc24hVwap: frame.utc24hVwap,
    funding8hVwap: frame.funding8hVwap,
    annualVol: surface3d.effectiveIv ?? frame.annualVol,
    yangZhangAnnualVol: surface3d.effectiveIv ?? frame.yangZhangAnnualVol,
    yangZhangSigmaBar: frame.yangZhangSigmaBar,
    rawAnnualVol: frame.annualVol,
    deltaSlope: surface3d.effectiveSlope ?? 0.5,
    horizonBars: surface3d.effectiveHorizon ?? frame.horizonBars,
    rawHorizonBars: frame.horizonBars,
    bandLower: surface3d.deltaBand?.long?.low ?? frame.bandLower,
    bandCost: surface3d.deltaBand?.long?.cost ?? frame.bandCost,
    bandUpper: surface3d.deltaBand?.long?.high ?? frame.bandUpper,
    ratio: surface3d.deltaBand?.longRatio ?? null,
    wave: surface3d.deltaBand?.omega ?? frame.wave,
    waveClamped: false,
    targetQuantile: frame.targetQuantile,
    kappaP: frame.kappaP,
    kappaPAdj: frame.kappaPAdj,
    muA: frame.muA,
    anchorCollapseDetected: frame.anchorCollapseDetected,
    mrRegime: frame.mrRegime,
    arCoefficient: frame.arCoefficient,
    halfLifeBars: frame.halfLifeBars,
    isMonotonicDecay: frame.isMonotonicDecay,
    zScore: frame.zScore,
    valueAtMark: surface3d.valueAtMark ?? frame.valueAtMark,
    slopeAtMark: surface3d.slopeAtMark ?? null,
    curvatureAtMark: surface3d.curvatureAtMark?.curvature ?? frame.curvature,
    bleedPerBar: surface3d.curvatureAtMark?.bleedPerBar ?? frame.bleedPerBar,
    effectiveBleedPerBar: surface3d.curvatureAtMark?.effectiveBleedPerBar ?? frame.effectiveBleedPerBar,
    exactBleed: surface3d.curvatureAtMark?.exactBleed ?? frame.exactBleed,
    hysteresisBuffer: surface3d.curvatureAtMark?.hysteresisBuffer ?? frame.hysteresisBuffer,
    uTargetProb: surface3d.wallTelemetry?.uTargetProb ?? frame.ouPassage?.uTargetProb ?? null,
    expectedBars: surface3d.wallTelemetry?.expectedBars ?? frame.ouPassage?.expectedBars ?? null,
    stopPrice: surface3d.wallTelemetry?.stopWallPrice ?? surface3d.sqrtLinearization?.stopPrice ?? null,
    targetPrice: surface3d.wallTelemetry?.targetWallPrice ?? surface3d.sqrtLinearization?.targetPrice ?? null,
    expectedEntryPrice: surface3d.ballistics?.expectedEntryPrice ?? frame.markPrice,
    breakevenPrice: surface3d.ballistics?.breakevenPrice ?? null,
    constantRiskWeight: surface3d.ballistics?.constantRiskWeight ?? frame.ladder?.constantRiskWeight ?? null,
    expectedNetBps: surface3d.ballistics?.expectedNetBps ?? null,
    ledgerMode: frame.ledgerMode,
    ledger: frame.ledger,
    netCarryPerBar: frame.netCarryPerBar,
    sessionLabel: frame.displaySessionLabel,
    lpMode: frame.lpMode,
  }
}

/**
 * Unified pure domain query for the Standalone 3D & Animated Formula Studio (?view=formula-studio).
 * Strictly pure, causal on playbackFrames, and free of Three.js/Vue/DOM/fetch dependencies.
 */
export function buildFormulaStudioState({
  rows,
  tradingDaysPerYear = null,
  barsPerYear = null,
  interval = null,
  sample = null,
  cursor = null,
  sceneId = 'tactical-ballistics',
  surfacePolarity = null,
  activeFormulaId = 'exponential-delta-bands',
  perspectiveId = null,
  perspectiveMap = null,
  sideMode = 'auto',
  ledgerMode = 'cex-perp-mm',
  targetQuantile = 0.68,
  ivDelta = 0,
  slopeDelta = 0,
  horizonDelta = 0,
  feeRate = 0.001,
  slippageRate = 0.0002,
  arbFriction = 0,
  rebalanceCost = 0,
  fundingRate = null,
  perpTwap = null,
  spotTwap = null,
  fundingCrowdingDelta = 0,
  stopPriceOverride = null,
  targetPriceOverride = null,
  stressJumpSigma = 0,
  universe = null,
} = {}) {
  const resolvedSceneId = STUDIO_SCENE_IDS.includes(sceneId) ? sceneId : 'tactical-ballistics'
  const resolvedFormulaId = FORMULA_PRD_IDS.includes(activeFormulaId) ? activeFormulaId : 'exponential-delta-bands'
  const meta = resolveStudioAnnualBarsAndInterval({ rows, interval, barsPerYear, tradingDaysPerYear, sample })
  if (!Array.isArray(rows) || rows.length < 5 || !(meta.annualBars > 0)) {
    return {
      status: 'insufficient',
      sceneId: resolvedSceneId,
      surfacePolarity: Number.isFinite(surfacePolarity) ? surfacePolarity : 1,
      activeBarIndex: 0,
      totalBars: Array.isArray(rows) ? rows.length : 0,
      barsPerYear: meta.annualBars,
      interval: meta.interval,
      baseline: null,
      surface3d: null,
      playbackFrames: [],
      woodbury: buildFormulaStudioWoodbury({ universe: null, rows: null }),
      prdEvaluations: [],
      activePrd: null,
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
    slippageRate,
    arbFriction,
    rebalanceCost,
    fundingRate,
    perpTwap,
    spotTwap,
    ledgerMode,
    sideMode,
  })
  if (playback.status !== 'ready' || !playback.frames.length) {
    return {
      status: 'insufficient',
      sceneId: resolvedSceneId,
      surfacePolarity: Number.isFinite(surfacePolarity) ? surfacePolarity : 1,
      activeBarIndex: 0,
      totalBars: rows.length,
      barsPerYear: playback.annualBars,
      interval: playback.interval,
      baseline: null,
      surface3d: null,
      playbackFrames: [],
      woodbury: buildFormulaStudioWoodbury({ universe: null, rows: null }),
      prdEvaluations: [],
      activePrd: null,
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

  const woodbury = buildFormulaStudioWoodbury({
    universe,
    rows,
    activeSymbol: sample?.symbol ?? null,
    cursor: activeBarIndex,
  })

  const mergedPerspectiveMap = { ...(perspectiveMap ?? {}) }
  if (perspectiveId) mergedPerspectiveMap[resolvedFormulaId] = perspectiveId

  const preliminaryPrds = evaluateAllFormulaPrds(
    buildPrdSnapshotFromStudio({ frame, woodbury, annualBars: playback.annualBars, fundingRate: fundingCrowding }),
    mergedPerspectiveMap,
  )
  const preActivePrd = preliminaryPrds.find((p) => p.id === resolvedFormulaId) ?? preliminaryPrds[0] ?? null
  const resolvedPolarity =
    surfacePolarity !== null && surfacePolarity !== undefined && Number.isFinite(Number(surfacePolarity))
      ? Number(surfacePolarity)
      : (preActivePrd?.activePerspective?.surfacePolarity ?? 1)

  const surface3d = buildFormulaStudioSurface({
    frame,
    annualBars: playback.annualBars,
    sceneId: resolvedSceneId,
    surfacePolarity: resolvedPolarity,
    sideMode,
    ivDelta,
    slopeDelta,
    horizonDelta,
    arbFriction,
    rebalanceCost,
    fundingCrowding,
    feeRate,
    slippageRate,
    stopPriceOverride,
    targetPriceOverride,
    stressJumpSigma,
  })

  const prdEvaluations = evaluateAllFormulaPrds(
    buildPrdSnapshotFromStudio({
      frame,
      surface3d,
      woodbury,
      annualBars: playback.annualBars,
      fundingRate: fundingCrowding,
    }),
    mergedPerspectiveMap,
  )
  const activePrd = prdEvaluations.find((p) => p.id === resolvedFormulaId) ?? prdEvaluations[0] ?? null

  return {
    status: 'ready',
    sceneId: resolvedSceneId,
    surfacePolarity: resolvedPolarity,
    activeFormulaId: resolvedFormulaId,
    activeBarIndex,
    totalBars: playback.frames.length,
    barsPerYear: playback.annualBars,
    interval: playback.interval,
    baseline: buildStudioBaseline({ frame, surface3d }),
    surface3d,
    playbackFrames: playback.frames,
    woodbury,
    prdEvaluations,
    activePrd,
  }
}
