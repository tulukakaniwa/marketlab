import { QUANT_PALETTE as PALETTE, resolveShelfBounds } from './velaQuantPalette.js'

export function paintIntradayOverlays(
  ctx,
  {
    overlays,
    dark = false,
    lineWidth = 1.25,
    showBandFill = true,
    ladderSpan = 'right-shelf',
    projectX,
    projectY,
    bounds,
  },
) {
  if (!ctx || !overlays || !bounds) return
  const pal = dark ? PALETTE.dark : PALETTE.light
  const wScale = Number.isFinite(lineWidth) && lineWidth > 0 ? lineWidth / 1.25 : 1
  const shelf = resolveShelfBounds(bounds, ladderSpan)

  ctx.save()
  ctx.beginPath()
  ctx.rect(bounds.left, bounds.top, bounds.width, bounds.height)
  ctx.clip()

  paintSegmentedBand(ctx, {
    upper: overlays.utc24hUpper ?? [],
    lower: overlays.utc24hLower ?? [],
    projectX,
    projectY,
    fill: showBandFill ? pal.vwapFill : null,
    stroke: pal.vwapStroke,
    lineWidth: 0.95 * wScale,
    dashed: [3, 3],
  })

  paintCurve(ctx, overlays.utc24hVwap ?? [], {
    projectX,
    projectY,
    color: pal.vwapLine,
    width: 1.35 * wScale,
    dashed: false,
  })

  paintCurve(ctx, overlays.funding8hVwap ?? [], {
    projectX,
    projectY,
    color: pal.fundingLine,
    width: 1.2 * wScale,
    dashed: [5, 4],
  })

  paintResonanceZone(ctx, overlays.resonanceZone, { pal, projectY, bounds: shelf })
  paintBarrierLine(ctx, overlays.targetLine, { pal, projectY, bounds: shelf, kind: 'target', wScale })
  paintBarrierLine(ctx, overlays.stopLine, { pal, projectY, bounds: shelf, kind: 'stop', wScale })
  paintMakerLadder(ctx, overlays.makerRungs ?? [], { dark, projectY, bounds: shelf, wScale })

  ctx.restore()
}

export function paintV2Bands(
  ctx,
  {
    costPath = [],
    formulaPath = [],
    showCostBand = false,
    showDeltaBand = false,
    deltaBandMode = 'auto',
    lineWidth = 1.25,
    showBandFill = true,
    dark = false,
    projectX,
    projectY,
    bounds,
  },
) {
  if (!ctx || !bounds || (!showCostBand && !showDeltaBand)) return
  const pal = dark ? PALETTE.dark : PALETTE.light
  const wScale = Number.isFinite(lineWidth) && lineWidth > 0 ? lineWidth / 1.25 : 1

  ctx.save()
  ctx.beginPath()
  ctx.rect(bounds.left, bounds.top, bounds.width, bounds.height)
  ctx.clip()

  const anchorByDate = new Map()
  if (Array.isArray(costPath)) {
    for (const pt of costPath) {
      if (pt?.date && Number.isFinite(pt.anchor)) anchorByDate.set(pt.date, pt)
    }
  }

  if (showCostBand && Array.isArray(costPath) && costPath.length) {
    // Preserve null values at invalid bars so paintCurve lifts the pen instead of bridging gaps!
    const anchorPts = costPath.map((pt) => ({
      date: pt?.date,
      value: Number.isFinite(pt?.anchor) ? pt.anchor : null,
    }))
    const upperPts = costPath.map((pt) => ({
      date: pt?.date,
      value: Number.isFinite(pt?.upper) ? pt.upper : null,
    }))
    const lowerPts = costPath.map((pt) => ({
      date: pt?.date,
      value: Number.isFinite(pt?.lower) ? pt.lower : null,
    }))
    if (showBandFill) {
      paintSegmentedBand(ctx, {
        upper: upperPts,
        lower: lowerPts,
        projectX,
        projectY,
        fill: pal.costFill,
        stroke: null,
      })
    }
    paintCurve(ctx, anchorPts, { projectX, projectY, color: pal.costAnchor, width: 1.65 * wScale, dashed: false })
    paintCurve(ctx, upperPts, { projectX, projectY, color: pal.costUpper, width: 1.0 * wScale, dashed: [4, 3] })
    paintCurve(ctx, lowerPts, { projectX, projectY, color: pal.costLower, width: 1.0 * wScale, dashed: [4, 3] })
  }

  if (showDeltaBand && Array.isArray(formulaPath) && formulaPath.length) {
    const mode = ['auto', 'long', 'short', 'both'].includes(deltaBandMode) ? deltaBandMode : 'auto'
    const longUp = []
    const longLow = []
    const shortUp = []
    const shortLow = []

    for (const pt of formulaPath) {
      const date = pt?.date
      const costRef = date ? anchorByDate.get(date) : null
      const closeVal = Number.isFinite(pt?.close) ? pt.close : costRef?.close
      const anchorVal = Number.isFinite(pt?.costAnchor) ? pt.costAnchor : costRef?.anchor
      const isShortRegime = Number.isFinite(closeVal) && Number.isFinite(anchorVal) && closeVal > anchorVal

      const allowLong = mode === 'long' || mode === 'both' || (mode === 'auto' && !isShortRegime)
      const allowShort = mode === 'short' || mode === 'both' || (mode === 'auto' && isShortRegime)

      // Emit explicit null sentinels whenever gated or out-of-regime so segments break cleanly!
      longUp.push({ date, value: allowLong && Number.isFinite(pt?.deltaUpper) ? pt.deltaUpper : null })
      longLow.push({ date, value: allowLong && Number.isFinite(pt?.deltaLower) ? pt.deltaLower : null })
      shortUp.push({ date, value: allowShort && Number.isFinite(pt?.deltaShortUpper) ? pt.deltaShortUpper : null })
      shortLow.push({ date, value: allowShort && Number.isFinite(pt?.deltaShortLower) ? pt.deltaShortLower : null })
    }

    if (showBandFill) {
      paintSegmentedBand(ctx, {
        upper: longUp,
        lower: longLow,
        projectX,
        projectY,
        fill: pal.deltaLongFill,
        stroke: null,
      })
      paintSegmentedBand(ctx, {
        upper: shortUp,
        lower: shortLow,
        projectX,
        projectY,
        fill: pal.deltaShortFill,
        stroke: null,
      })
    }

    paintCurve(ctx, longUp, { projectX, projectY, color: pal.deltaLongUpper, width: 1.15 * wScale, dashed: [3, 3] })
    paintCurve(ctx, longLow, { projectX, projectY, color: pal.deltaLongLower, width: 1.15 * wScale, dashed: [3, 3] })
    paintCurve(ctx, shortUp, { projectX, projectY, color: pal.deltaShortUpper, width: 1.1 * wScale, dashed: [2, 4] })
    paintCurve(ctx, shortLow, { projectX, projectY, color: pal.deltaShortLower, width: 1.1 * wScale, dashed: [2, 4] })
  }

  ctx.restore()
}

function paintSegmentedBand(ctx, { upper, lower, projectX, projectY, fill, stroke, lineWidth = 1, dashed = [3, 3] }) {
  if (!Array.isArray(upper) || !Array.isArray(lower) || !upper.length || !lower.length) return
  const count = Math.min(upper.length, lower.length)
  const segments = []
  let curUp = []
  let curLow = []
  let prevBucket = null

  const flush = () => {
    if (curUp.length >= 2) segments.push({ ptsUp: curUp, ptsLow: curLow })
    curUp = []
    curLow = []
    prevBucket = null
  }

  for (let i = 0; i < count; i += 1) {
    const up = upper[i]
    const low = lower[i]
    if (!up?.date || !Number.isFinite(up.value) || !Number.isFinite(low?.value)) {
      flush()
      continue
    }
    if (prevBucket !== null && up.bucket !== undefined && up.bucket !== prevBucket) {
      flush()
    }
    const x = projectX(up.date)
    const yU = projectY(up.value)
    const yL = projectY(low.value)
    if (!Number.isFinite(x) || !Number.isFinite(yU) || !Number.isFinite(yL)) {
      flush()
      continue
    }
    curUp.push([x, yU])
    curLow.push([x, yL])
    prevBucket = up.bucket ?? null
  }
  flush()

  for (const { ptsUp, ptsLow } of segments) {
    if (fill) {
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.moveTo(ptsUp[0][0], ptsUp[0][1])
      for (let i = 1; i < ptsUp.length; i += 1) ctx.lineTo(ptsUp[i][0], ptsUp[i][1])
      for (let i = ptsLow.length - 1; i >= 0; i -= 1) ctx.lineTo(ptsLow[i][0], ptsLow[i][1])
      ctx.closePath()
      ctx.fill()
    }
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = lineWidth
      ctx.setLineDash(dashed)
      for (const line of [ptsUp, ptsLow]) {
        ctx.beginPath()
        ctx.moveTo(line[0][0], line[0][1])
        for (let i = 1; i < line.length; i += 1) ctx.lineTo(line[i][0], line[i][1])
        ctx.stroke()
      }
      ctx.setLineDash([])
    }
  }
}

function paintCurve(ctx, points, { projectX, projectY, color, width, dashed }) {
  if (!Array.isArray(points) || !points.length) return
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.setLineDash(Array.isArray(dashed) ? dashed : [])
  ctx.beginPath()
  let segLen = 0,
    lastX = 0,
    lastY = 0,
    prevBucket = null
  const endSeg = () => {
    if (segLen === 1) {
      ctx.moveTo(lastX - 3, lastY)
      ctx.lineTo(lastX + 3, lastY)
    }
    segLen = 0
    prevBucket = null
  }
  for (const pt of points) {
    if (!pt?.date || !Number.isFinite(pt.value)) {
      endSeg()
      continue
    }
    if (prevBucket !== null && pt.bucket !== undefined && pt.bucket !== prevBucket) endSeg()
    const x = projectX(pt.date)
    const y = projectY(pt.value)
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      endSeg()
      continue
    }
    if (segLen === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
    segLen += 1
    lastX = x
    lastY = y
    prevBucket = pt.bucket ?? null
  }
  endSeg()
  ctx.stroke()
  ctx.setLineDash([])
}

function paintBarrierLine(ctx, line, { pal, projectY, bounds, kind, wScale = 1 }) {
  if (!line || !Number.isFinite(line.price)) return
  const y = projectY(line.price)
  if (!Number.isFinite(y) || y < bounds.top || y > bounds.top + bounds.height) return
  const isStop = kind === 'stop'
  ctx.save()
  ctx.strokeStyle = isStop ? pal.stopStroke : pal.targetStroke
  ctx.lineWidth = (isStop ? 1.35 : 1.25) * wScale
  ctx.setLineDash(isStop ? [6, 3] : [4, 3])
  ctx.beginPath()
  ctx.moveTo(bounds.left, y)
  ctx.lineTo(bounds.left + bounds.width, y)
  ctx.stroke()
  ctx.setLineDash([])

  const tag = line.label ?? (isStop ? '止损壁' : '止盈壁')
  ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif'
  const tw = ctx.measureText(tag).width + 8
  const tx = bounds.left + 6
  ctx.fillStyle = isStop ? pal.stopBg : pal.targetBg
  ctx.fillRect(tx, y - 13, tw, 12)
  ctx.fillStyle = isStop ? pal.stopText : pal.targetText
  ctx.fillText(tag, tx + 4, y - 3)
  ctx.restore()
}

function paintMakerLadder(ctx, rungs, { dark, projectY, bounds, wScale = 1 }) {
  if (!Array.isArray(rungs) || !rungs.length) return
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace'
  for (const rung of rungs) {
    const y = projectY(rung.price)
    if (!Number.isFinite(y) || y < bounds.top || y > bounds.top + bounds.height) continue
    const isSell = rung.side === 'sell'
    const isBlocked = Boolean(rung.blocked) || !(Number(rung.weight) > 0)
    ctx.save()
    ctx.globalAlpha = isBlocked ? 0.38 : 0.92
    ctx.strokeStyle = isBlocked
      ? dark
        ? 'rgba(148, 163, 184, 0.5)'
        : 'rgba(100, 116, 139, 0.5)'
      : isSell
        ? dark
          ? 'rgba(208, 107, 111, 0.85)'
          : 'rgba(139, 30, 36, 0.82)'
        : dark
          ? 'rgba(60, 163, 139, 0.85)'
          : 'rgba(15, 107, 88, 0.82)'
    ctx.lineWidth = (isBlocked ? 0.95 : 1.15) * wScale
    ctx.setLineDash(isBlocked ? [2, 4] : [4, 3])
    ctx.beginPath()
    ctx.moveTo(bounds.left, y)
    ctx.lineTo(bounds.left + bounds.width, y)
    ctx.stroke()
    ctx.setLineDash([])

    const dirTag = isSell ? '空' : '多'
    const weightPct = Number.isFinite(rung.weight) ? `${(rung.weight * 100).toFixed(0)}%` : '0%'
    const prob = Number.isFinite(rung.fillBeforeTargetProb)
      ? ` · u=${(rung.fillBeforeTargetProb * 100).toFixed(0)}%`
      : ''
    const suffix = isBlocked ? ' [抑制]' : prob
    const tag = `${dirTag} L${(rung.index ?? 0) + 1} w*=${weightPct}${suffix}`
    const tw = ctx.measureText(tag).width + 10
    const tx = Math.max(bounds.left + 6, bounds.left + bounds.width - tw - 10)
    ctx.fillStyle = isBlocked
      ? dark
        ? 'rgba(30, 41, 59, 0.86)'
        : 'rgba(241, 245, 249, 0.92)'
      : isSell
        ? dark
          ? 'rgba(76, 24, 28, 0.88)'
          : 'rgba(252, 238, 238, 0.94)'
        : dark
          ? 'rgba(15, 58, 49, 0.88)'
          : 'rgba(232, 246, 242, 0.94)'
    ctx.fillRect(tx, y - 14, tw, 13)
    ctx.fillStyle = isBlocked
      ? dark
        ? '#94a3b8'
        : '#64748b'
      : isSell
        ? dark
          ? '#f3b7ba'
          : '#7a1a1f'
        : dark
          ? '#a7e3d4'
          : '#0b5344'
    ctx.fillText(tag, tx + 5, y - 4)
    ctx.restore()
  }
}

function paintResonanceZone(ctx, zone, { pal, projectY, bounds }) {
  if (!zone?.corridor) return
  const yLow = projectY(zone.corridor.matchLow)
  const yHigh = projectY(zone.corridor.matchHigh)
  if (!Number.isFinite(yLow) || !Number.isFinite(yHigh)) return
  const top = Math.min(yLow, yHigh)
  const height = Math.max(2, Math.abs(yLow - yHigh))

  ctx.fillStyle = zone.hasResonance ? pal.resFillActive : pal.resFillIdle
  ctx.fillRect(bounds.left, top, bounds.width, height)

  ctx.strokeStyle = zone.hasResonance ? pal.resStrokeActive : pal.resStrokeIdle
  ctx.lineWidth = 1
  ctx.strokeRect(bounds.left, top, bounds.width, height)

  ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif'
  const label = zone.hasResonance
    ? `LP/Gamma共振 ${(zone.resonanceStrength * 100).toFixed(0)}% · ×${zone.oddsBoost.toFixed(2)}`
    : '指数 GetDelta 共振观察带'
  ctx.fillStyle = zone.hasResonance ? pal.resTextActive : pal.resTextIdle
  ctx.fillText(label, bounds.left + 8, Math.max(bounds.top + 12, top - 3))
}
