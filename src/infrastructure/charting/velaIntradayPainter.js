export function paintIntradayOverlays(ctx, { overlays, dark = false, projectX, projectY, bounds }) {
  if (!ctx || !overlays || !bounds) return
  ctx.save()
  ctx.beginPath()
  ctx.rect(bounds.left, bounds.top, bounds.width, bounds.height)
  ctx.clip()

  paintVwapBand(ctx, {
    upper: overlays.utc24hUpper ?? [],
    lower: overlays.utc24hLower ?? [],
    projectX,
    projectY,
    fill: dark ? 'rgba(56, 189, 248, 0.08)' : 'rgba(14, 165, 233, 0.08)',
    stroke: dark ? 'rgba(56, 189, 248, 0.42)' : 'rgba(2, 132, 199, 0.35)',
  })

  paintCurve(ctx, overlays.utc24hVwap ?? [], {
    projectX,
    projectY,
    color: dark ? '#38bdf8' : '#0284c7',
    width: 1.5,
    dashed: false,
  })

  paintCurve(ctx, overlays.funding8hVwap ?? [], {
    projectX,
    projectY,
    color: dark ? '#fbbf24' : '#d97706',
    width: 1.35,
    dashed: [5, 4],
  })

  paintResonanceZone(ctx, overlays.resonanceZone, { dark, projectY, bounds })
  paintBarrierLine(ctx, overlays.targetLine, { dark, projectY, bounds, kind: 'target' })
  paintBarrierLine(ctx, overlays.stopLine, { dark, projectY, bounds, kind: 'stop' })
  paintMakerLadder(ctx, overlays.makerRungs ?? [], { dark, projectY, bounds })

  ctx.restore()
}

export function paintV2Bands(
  ctx,
  {
    costPath = [],
    formulaPath = [],
    showCostBand = false,
    showDeltaBand = false,
    dark = false,
    projectX,
    projectY,
    bounds,
  },
) {
  if (!ctx || !bounds || (!showCostBand && !showDeltaBand)) return
  ctx.save()
  ctx.beginPath()
  ctx.rect(bounds.left, bounds.top, bounds.width, bounds.height)
  ctx.clip()

  if (showCostBand && Array.isArray(costPath) && costPath.length) {
    const anchorPts = []
    const upperPts = []
    const lowerPts = []
    for (const pt of costPath) {
      if (!pt?.date) continue
      if (Number.isFinite(pt.anchor)) anchorPts.push({ date: pt.date, value: pt.anchor })
      if (Number.isFinite(pt.upper)) upperPts.push({ date: pt.date, value: pt.upper })
      if (Number.isFinite(pt.lower)) lowerPts.push({ date: pt.date, value: pt.lower })
    }
    paintCurve(ctx, anchorPts, { projectX, projectY, color: dark ? '#34d399' : '#0e7558', width: 1.6, dashed: false })
    paintCurve(ctx, upperPts, { projectX, projectY, color: dark ? '#f59e0b' : '#8b5a16', width: 1, dashed: [4, 3] })
    paintCurve(ctx, lowerPts, { projectX, projectY, color: dark ? '#60a5fa' : '#274f9f', width: 1, dashed: [4, 3] })
  }

  if (showDeltaBand && Array.isArray(formulaPath) && formulaPath.length) {
    const longUp = []
    const longLow = []
    const shortUp = []
    const shortLow = []
    for (const pt of formulaPath) {
      if (!pt?.date) continue
      if (Number.isFinite(pt.deltaUpper)) longUp.push({ date: pt.date, value: pt.deltaUpper })
      if (Number.isFinite(pt.deltaLower)) longLow.push({ date: pt.date, value: pt.deltaLower })
      if (Number.isFinite(pt.deltaShortUpper)) shortUp.push({ date: pt.date, value: pt.deltaShortUpper })
      if (Number.isFinite(pt.deltaShortLower)) shortLow.push({ date: pt.date, value: pt.deltaShortLower })
    }
    paintCurve(ctx, longUp, { projectX, projectY, color: dark ? '#fb923c' : '#9a4f00', width: 1.1, dashed: [2, 3] })
    paintCurve(ctx, longLow, { projectX, projectY, color: dark ? '#38bdf8' : '#1f5fbf', width: 1.1, dashed: [2, 3] })
    paintCurve(ctx, shortUp, { projectX, projectY, color: dark ? '#f87171' : '#b3261e', width: 1, dashed: [2, 4] })
    paintCurve(ctx, shortLow, { projectX, projectY, color: dark ? '#fb7185' : '#c2410c', width: 1, dashed: [2, 4] })
  }

  ctx.restore()
}

function paintVwapBand(ctx, { upper, lower, projectX, projectY, fill, stroke }) {
  if (!Array.isArray(upper) || !Array.isArray(lower) || !upper.length || !lower.length) return
  const lowerByKey = new Map()
  for (const pt of lower) {
    if (!pt) continue
    const key = Number.isFinite(pt.timestamp) ? pt.timestamp : pt.date
    if (key !== undefined && key !== null) lowerByKey.set(key, pt)
  }
  const ptsUp = []
  const ptsLow = []
  for (const up of upper) {
    if (!up) continue
    const key = Number.isFinite(up.timestamp) ? up.timestamp : up.date
    const low = lowerByKey.get(key)
    if (!low) continue
    const x = projectX(up.date)
    const yU = projectY(up.value)
    const yL = projectY(low.value)
    if (Number.isFinite(x) && Number.isFinite(yU) && Number.isFinite(yL)) {
      ptsUp.push([x, yU])
      ptsLow.push([x, yL])
    }
  }
  if (ptsUp.length < 2) return
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.moveTo(ptsUp[0][0], ptsUp[0][1])
  for (let i = 1; i < ptsUp.length; i += 1) ctx.lineTo(ptsUp[i][0], ptsUp[i][1])
  for (let i = ptsLow.length - 1; i >= 0; i -= 1) ctx.lineTo(ptsLow[i][0], ptsLow[i][1])
  ctx.closePath()
  ctx.fill()

  ctx.strokeStyle = stroke
  ctx.lineWidth = 1
  ctx.setLineDash([3, 3])
  for (const line of [ptsUp, ptsLow]) {
    ctx.beginPath()
    ctx.moveTo(line[0][0], line[0][1])
    for (let i = 1; i < line.length; i += 1) ctx.lineTo(line[i][0], line[i][1])
    ctx.stroke()
  }
  ctx.setLineDash([])
}

function paintCurve(ctx, points, { projectX, projectY, color, width, dashed }) {
  if (!Array.isArray(points) || points.length < 2) return
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.setLineDash(Array.isArray(dashed) ? dashed : [])
  ctx.beginPath()
  let started = false
  for (const pt of points) {
    const x = projectX(pt.date)
    const y = projectY(pt.value)
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      started = false
      continue
    }
    if (!started) {
      ctx.moveTo(x, y)
      started = true
    } else {
      ctx.lineTo(x, y)
    }
  }
  ctx.stroke()
  ctx.setLineDash([])
}

function paintBarrierLine(ctx, line, { dark, projectY, bounds, kind }) {
  if (!line || !Number.isFinite(line.price)) return
  const y = projectY(line.price)
  if (!Number.isFinite(y) || y < bounds.top || y > bounds.top + bounds.height) return
  const isStop = kind === 'stop'
  ctx.save()
  ctx.strokeStyle = isStop ? (dark ? '#f87171' : '#dc2626') : dark ? '#34d399' : '#059669'
  ctx.lineWidth = isStop ? 1.4 : 1.25
  ctx.setLineDash(isStop ? [6, 3] : [4, 3])
  ctx.beginPath()
  ctx.moveTo(bounds.left, y)
  ctx.lineTo(bounds.left + bounds.width, y)
  ctx.stroke()
  ctx.setLineDash([])

  const tag = line.label ?? (isStop ? '止损壁' : '止盈壁')
  ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif'
  const tw = ctx.measureText(tag).width + 8
  const tx = bounds.left + 8
  ctx.fillStyle = isStop
    ? dark
      ? 'rgba(127, 29, 29, 0.85)'
      : 'rgba(254, 226, 226, 0.92)'
    : dark
      ? 'rgba(6, 78, 59, 0.85)'
      : 'rgba(209, 250, 229, 0.92)'
  ctx.fillRect(tx, y - 13, tw, 12)
  ctx.fillStyle = isStop ? (dark ? '#fca5a5' : '#991b1b') : dark ? '#6ee7b7' : '#065f46'
  ctx.fillText(tag, tx + 4, y - 3)
  ctx.restore()
}

function paintMakerLadder(ctx, rungs, { dark, projectY, bounds }) {
  if (!Array.isArray(rungs) || !rungs.length) return
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace'
  for (const rung of rungs) {
    const y = projectY(rung.price)
    if (!Number.isFinite(y) || y < bounds.top || y > bounds.top + bounds.height) continue
    const isSell = rung.side === 'sell'
    const isBlocked = Boolean(rung.blocked) || !(Number(rung.weight) > 0)
    ctx.save()
    ctx.globalAlpha = isBlocked ? 0.35 : 0.92
    ctx.strokeStyle = isBlocked
      ? dark
        ? 'rgba(148, 163, 184, 0.55)'
        : 'rgba(100, 116, 139, 0.55)'
      : isSell
        ? dark
          ? 'rgba(248, 113, 113, 0.82)'
          : 'rgba(220, 38, 38, 0.78)'
        : dark
          ? 'rgba(52, 211, 153, 0.82)'
          : 'rgba(5, 150, 105, 0.78)'
    ctx.lineWidth = isBlocked ? 0.95 : 1.2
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
    const tx = Math.max(bounds.left + 8, bounds.left + bounds.width - tw - 12)
    ctx.fillStyle = isBlocked
      ? dark
        ? 'rgba(30, 41, 59, 0.85)'
        : 'rgba(241, 245, 249, 0.9)'
      : isSell
        ? dark
          ? 'rgba(127, 29, 29, 0.85)'
          : 'rgba(254, 242, 242, 0.92)'
        : dark
          ? 'rgba(6, 78, 59, 0.85)'
          : 'rgba(236, 253, 245, 0.92)'
    ctx.fillRect(tx, y - 14, tw, 13)
    ctx.fillStyle = isBlocked
      ? dark
        ? '#94a3b8'
        : '#64748b'
      : isSell
        ? dark
          ? '#fca5a5'
          : '#b91c1c'
        : dark
          ? '#6ee7b7'
          : '#047857'
    ctx.fillText(tag, tx + 5, y - 4)
    ctx.restore()
  }
}

function paintResonanceZone(ctx, zone, { dark, projectY, bounds }) {
  if (!zone?.corridor) return
  const yLow = projectY(zone.corridor.matchLow)
  const yHigh = projectY(zone.corridor.matchHigh)
  if (!Number.isFinite(yLow) || !Number.isFinite(yHigh)) return
  const top = Math.min(yLow, yHigh)
  const height = Math.max(2, Math.abs(yLow - yHigh))

  ctx.fillStyle = zone.hasResonance
    ? dark
      ? 'rgba(168, 85, 247, 0.18)'
      : 'rgba(147, 51, 234, 0.14)'
    : dark
      ? 'rgba(148, 163, 184, 0.08)'
      : 'rgba(100, 116, 139, 0.07)'
  ctx.fillRect(bounds.left, top, bounds.width, height)

  ctx.strokeStyle = zone.hasResonance
    ? dark
      ? 'rgba(192, 132, 252, 0.7)'
      : 'rgba(126, 34, 206, 0.65)'
    : dark
      ? 'rgba(148, 163, 184, 0.35)'
      : 'rgba(100, 116, 139, 0.35)'
  ctx.lineWidth = 1
  ctx.strokeRect(bounds.left, top, bounds.width, height)

  ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif'
  const label = zone.hasResonance
    ? `LP/Gamma共振 ${(zone.resonanceStrength * 100).toFixed(0)}% · ×${zone.oddsBoost.toFixed(2)}`
    : '指数 GetDelta 共振观察带'
  ctx.fillStyle = zone.hasResonance ? (dark ? '#e9d5ff' : '#6b21a8') : dark ? '#cbd5e1' : '#475569'
  ctx.fillText(label, bounds.left + 10, Math.max(bounds.top + 12, top - 3))
}
