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
  paintMakerLadder(ctx, overlays.makerRungs ?? [], { dark, projectY, bounds })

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

function paintMakerLadder(ctx, rungs, { dark, projectY, bounds }) {
  if (!Array.isArray(rungs) || !rungs.length) return
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace'
  for (const rung of rungs) {
    const y = projectY(rung.price)
    if (!Number.isFinite(y) || y < bounds.top || y > bounds.top + bounds.height) continue
    ctx.strokeStyle = dark ? 'rgba(52, 211, 153, 0.78)' : 'rgba(5, 150, 105, 0.75)'
    ctx.lineWidth = 1.15
    ctx.setLineDash([4, 3])
    ctx.beginPath()
    ctx.moveTo(bounds.left, y)
    ctx.lineTo(bounds.left + bounds.width, y)
    ctx.stroke()
    ctx.setLineDash([])

    const prob = Number.isFinite(rung.fillBeforeTargetProb)
      ? ` · FP ${(rung.fillBeforeTargetProb * 100).toFixed(0)}%`
      : ''
    const tag = `${rung.label}${prob}`
    const tw = ctx.measureText(tag).width + 10
    const tx = Math.max(bounds.left + 8, bounds.left + bounds.width - tw - 12)
    ctx.fillStyle = dark ? 'rgba(6, 78, 59, 0.85)' : 'rgba(236, 253, 245, 0.92)'
    ctx.fillRect(tx, y - 14, tw, 13)
    ctx.fillStyle = dark ? '#6ee7b7' : '#047857'
    ctx.fillText(tag, tx + 5, y - 4)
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
    : 'GetDelta.low 共振观察带'
  ctx.fillStyle = zone.hasResonance ? (dark ? '#e9d5ff' : '#6b21a8') : dark ? '#cbd5e1' : '#475569'
  ctx.fillText(label, bounds.left + 10, Math.max(bounds.top + 12, top - 3))
}
