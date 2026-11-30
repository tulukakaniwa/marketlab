import { invertExponentialDeltaBand } from '../formulas/exponentialDeltaBands.js'

export const STRESS_SHOCK_PRESETS = Object.freeze([
  {
    id: 'none',
    label: '实盘基线',
    summary: '清零冲击覆盖，恢复当前历史帧真实波动与费率基线',
    patch: { ivMultiplier: 1, stressJumpSigma: 0, fundingDelta: 0, frictionMultiplier: 1 },
  },
  {
    id: 'vol-spike',
    label: '波动膨胀 (+50% σ)',
    summary: '模拟重大事件前夕或破位时隐含波动率骤升 50%，检验带宽外扩与风险仓位收缩',
    patch: { ivMultiplier: 1.5, stressJumpSigma: 0, fundingDelta: 0, frictionMultiplier: 1 },
  },
  {
    id: 'gap-drop',
    label: '逆向跳空 (-2.5σ)',
    summary: '模拟首根 K 线直接发生 2.5 倍极差逆向跳空插针，检验深档接单是否直接打穿止损墙',
    patch: { ivMultiplier: 1.2, stressJumpSigma: 2.5, fundingDelta: 0, frictionMultiplier: 1.5 },
  },
  {
    id: 'funding-crowd',
    label: '费率拥挤 (+5bps)',
    summary: '模拟永续同向拥挤（每 8h 额外支出 5bps），观察 KKT 求解器对深档挂单的自动削减',
    patch: { ivMultiplier: 1, stressJumpSigma: 0, fundingDelta: 0.0005, frictionMultiplier: 1 },
  },
  {
    id: 'fee-double',
    label: '盘口摩擦翻倍',
    summary: '模拟盘口点差走阔与滑点翻倍，观察手续费死区扩张及盈亏平衡线外移',
    patch: { ivMultiplier: 1, stressJumpSigma: 0, fundingDelta: 0, frictionMultiplier: 2 },
  },
])

/**
 * Marching-squares zero-crossing contour extractor over 2D (hIndex, pIndex) surface grid.
 * Returns world-mappable fractional cell segments where metric crosses `threshold` (default EV = 0).
 */
export function computeSurfaceIsoContour(grid, selector = (c) => c?.netEdgeBps ?? 0, threshold = 0) {
  if (!Array.isArray(grid) || grid.length < 2 || !Array.isArray(grid[0]) || grid[0].length < 2) {
    return []
  }
  const hCount = grid.length
  const pCount = grid[0].length
  const segments = []

  const interp = (vA, vB) => {
    const d = vB - vA
    if (Math.abs(d) < 1e-12) return 0.5
    return Math.max(0, Math.min(1, (threshold - vA) / d))
  }

  for (let h = 0; h < hCount - 1; h += 1) {
    for (let p = 0; p < pCount - 1; p += 1) {
      const c00 = grid[h][p]
      const c10 = grid[h][p + 1]
      const c01 = grid[h + 1][p]
      const c11 = grid[h + 1][p + 1]
      const v00 = selector(c00) - threshold
      const v10 = selector(c10) - threshold
      const v01 = selector(c01) - threshold
      const v11 = selector(c11) - threshold
      if (![v00, v10, v01, v11].every(Number.isFinite)) continue

      const crossings = []
      if (v00 >= 0 !== v10 >= 0) {
        const t = interp(v00, v10)
        crossings.push({
          hFrac: h / (hCount - 1),
          pFrac: (p + t) / (pCount - 1),
          price: c00.price + t * (c10.price - c00.price),
          horizonBars: c00.horizonBars,
        })
      }
      if (v10 >= 0 !== v11 >= 0) {
        const t = interp(v10, v11)
        crossings.push({
          hFrac: (h + t) / (hCount - 1),
          pFrac: (p + 1) / (pCount - 1),
          price: c10.price,
          horizonBars: c10.horizonBars + t * (c11.horizonBars - c10.horizonBars),
        })
      }
      if (v01 >= 0 !== v11 >= 0) {
        const t = interp(v01, v11)
        crossings.push({
          hFrac: (h + 1) / (hCount - 1),
          pFrac: (p + t) / (pCount - 1),
          price: c01.price + t * (c11.price - c01.price),
          horizonBars: c01.horizonBars,
        })
      }
      if (v00 >= 0 !== v01 >= 0) {
        const t = interp(v00, v01)
        crossings.push({
          hFrac: (h + t) / (hCount - 1),
          pFrac: p / (pCount - 1),
          price: c00.price,
          horizonBars: c00.horizonBars + t * (c01.horizonBars - c00.horizonBars),
        })
      }

      if (crossings.length >= 2) {
        segments.push({ a: crossings[0], b: crossings[1] })
        if (crossings.length === 4) {
          segments.push({ a: crossings[2], b: crossings[3] })
        }
      }
    }
  }
  return segments
}

/**
 * Extracts exact 2D orthogonal cross-sections at a pinned or hovered (hIndex, pIndex) cell:
 *   1. Fixed Horizon H* -> Payoff / Net Edge vs Price P (eliminates perspective slope illusion)
 *   2. Fixed Price P*   -> Value / Bleed / Density vs Horizon H
 */
export function extractOrthogonalSlices(surface3d, coords = null) {
  const grid = surface3d?.grid
  if (!Array.isArray(grid) || !grid.length || !grid[0]?.length) return null
  const hCount = grid.length
  const pCount = grid[0].length
  const hIndex = Math.max(0, Math.min(hCount - 1, coords?.hIndex ?? Math.floor(hCount / 2)))
  const pIndex = Math.max(0, Math.min(pCount - 1, coords?.pIndex ?? Math.floor(pCount / 2)))
  const focusCell = grid[hIndex][pIndex]

  const metricOf = (cell) => {
    if (surface3d.sceneId === 'ou-barrier-wave') return (cell.normDensity ?? 0) * 100
    if (Number.isFinite(cell.netEdgeBps)) return cell.netEdgeBps
    return Number.isFinite(cell.polarityScore) ? cell.polarityScore * 1e4 : 0
  }

  const priceRow = grid[hIndex].map((cell, idx) => ({
    pIndex: idx,
    price: cell.price,
    metric: metricOf(cell),
    value: cell.value,
    zone: cell.zone,
    inRange: cell.inRange,
  }))
  const zeroCrossPrices = []
  for (let i = 0; i < priceRow.length - 1; i += 1) {
    const a = priceRow[i]
    const b = priceRow[i + 1]
    if (a.metric >= 0 !== b.metric >= 0 && Math.abs(b.metric - a.metric) > 1e-9) {
      const t = (0 - a.metric) / (b.metric - a.metric)
      zeroCrossPrices.push(a.price + t * (b.price - a.price))
    }
  }

  const horizonCol = grid.map((row, idx) => {
    const cell = row[pIndex]
    return {
      hIndex: idx,
      horizonBars: cell.horizonBars,
      metric: metricOf(cell),
      value: cell.value,
      bleedPerBar: cell.effectiveBleedPerBar ?? cell.bleedPerBar ?? 0,
    }
  })

  return {
    hIndex,
    pIndex,
    focusPrice: focusCell.price,
    focusHorizonBars: focusCell.horizonBars,
    focusMetric: metricOf(focusCell),
    metricUnit: surface3d.sceneId === 'ou-barrier-wave' ? '% 峰值密度' : 'bps',
    zeroCrossPrices,
    priceSlice: priceRow,
    horizonSlice: horizonCol,
  }
}

/**
 * Computes Ghost-Car tactical deltas between current live state and a locked baseline ghost snapshot.
 */
export function computeGhostComparison(currentSurface, ghostSurface) {
  if (!currentSurface || !ghostSurface) return null
  const curBal = currentSurface.ballistics
  const ghBal = ghostSurface.ballistics
  const curWall = currentSurface.wallTelemetry
  const ghWall = ghostSurface.wallTelemetry
  const curWin = curWall?.uTargetProb ?? curBal?.ouTargetProb ?? null
  const ghWin = ghWall?.uTargetProb ?? ghBal?.ouTargetProb ?? null
  const curEv = curBal?.expectedNetBps ?? null
  const ghEv = ghBal?.expectedNetBps ?? null
  const curRiskW = curBal?.constantRiskWeight ?? null
  const ghRiskW = ghBal?.constantRiskWeight ?? null
  const curBandW =
    currentSurface.deltaBand?.long && currentSurface.valueAtMark > 0
      ? (currentSurface.deltaBand.long.high - currentSurface.deltaBand.long.low) / currentSurface.valueAtMark
      : null
  const ghBandW =
    ghostSurface.deltaBand?.long && ghostSurface.valueAtMark > 0
      ? (ghostSurface.deltaBand.long.high - ghostSurface.deltaBand.long.low) / ghostSurface.valueAtMark
      : null

  return {
    deltaWinProb: curWin !== null && ghWin !== null ? curWin - ghWin : null,
    deltaExpectedNetBps: curEv !== null && ghEv !== null ? curEv - ghEv : null,
    deltaRiskWeight: curRiskW !== null && ghRiskW !== null ? curRiskW - ghRiskW : null,
    deltaBandWidthPct: curBandW !== null && ghBandW !== null ? curBandW - ghBandW : null,
    ghostStopPrice: ghWall?.stopWallPrice ?? ghBal?.stopPrice ?? null,
    ghostTargetPrice: ghWall?.targetWallPrice ?? ghBal?.targetPrice ?? null,
    ghostIv: ghostSurface.effectiveIv ?? null,
  }
}

/**
 * Closed-form inverse solver when dragging the 3D [P_low, P_high] boundary wall gizmo.
 */
export function solveBandGizmoInversion({
  handleId,
  draggedPrice,
  anchorPrice,
  currentBandLow,
  currentBandHigh,
  horizonBars,
  annualBars,
  baseIv,
  feeRate = 0,
} = {}) {
  if (!(anchorPrice > 0) || !(draggedPrice > 0) || !(horizonBars > 0) || !(annualBars > 0)) return null
  let nextLow
  let nextHigh
  if (handleId === 'band-low') {
    nextLow = Math.min(anchorPrice * 0.996, Math.max(anchorPrice * 0.45, draggedPrice))
    nextHigh = Math.max(anchorPrice * 1.004, currentBandHigh)
  } else if (handleId === 'band-high') {
    nextHigh = Math.max(anchorPrice * 1.004, Math.min(anchorPrice * 2.2, draggedPrice))
    nextLow = Math.min(anchorPrice * 0.996, currentBandLow)
  } else {
    return null
  }
  const inv = invertExponentialDeltaBand({
    lowerPrice: nextLow,
    upperPrice: nextHigh,
    entryPrice: anchorPrice,
    horizonBars,
    barsPerYear: annualBars,
    realizedVol: baseIv,
    feeRate,
  })
  if (!inv) return null
  return {
    impliedVol: inv.impliedVol,
    ivDelta: inv.impliedVol - baseIv,
    impliedDeltaSlope: inv.impliedDeltaSlope,
    lowerPrice: nextLow,
    upperPrice: nextHigh,
  }
}

/**
 * Prefix-causal detector for high-signal timeline replay bookmarks ("Killcam Markers").
 */
export function detectPlaybackBookmarks(frames = []) {
  if (!Array.isArray(frames) || frames.length < 6) return []
  const picks = []
  let maxVolIdx = -1
  let maxVol = -1
  let maxWickIdx = -1
  let maxWickRatio = -1
  let lastBreakIdx = -1
  let lastCollapseIdx = -1

  for (let i = 2; i < frames.length; i += 1) {
    const f = frames[i]
    if ((f.yangZhangAnnualVol ?? 0) > maxVol) {
      maxVol = f.yangZhangAnnualVol
      maxVolIdx = i
    }
    const wickRatio = f.markPrice > 0 ? (f.high - f.low) / f.markPrice : 0
    if (wickRatio > maxWickRatio) {
      maxWickRatio = wickRatio
      maxWickIdx = i
    }
    if (f.bandLower > 0 && f.bandUpper > 0 && (f.low < f.bandLower || f.high > f.bandUpper)) {
      lastBreakIdx = i
    }
    if (f.anchorCollapseDetected) {
      lastCollapseIdx = i
    }
  }

  const seen = new Set()
  const addPick = (index, kind, label) => {
    if (index < 0 || seen.has(index)) return
    seen.add(index)
    picks.push({ index, kind, label, date: frames[index]?.date ?? `#${index + 1}` })
  }

  addPick(maxVolIdx, 'vol-peak', '高波峰值')
  addPick(maxWickIdx, 'wick-shock', '极差长影')
  addPick(lastBreakIdx, 'band-break', '破带越界')
  addPick(lastCollapseIdx, 'anchor-collapse', '锚点同漂')
  addPick(frames.length - 1, 'latest', '最新帧')
  return picks.sort((a, b) => a.index - b.index)
}
