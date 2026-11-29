/** Vela's time boundary is epoch milliseconds; saved Lab drawings use dates/seconds. */
export function toVelaTime(time) {
  if (typeof time === 'number') return time * 1000
  if (time && typeof time === 'object') {
    return Date.UTC(time.year, time.month - 1, time.day)
  }
  if (typeof time !== 'string') return NaN
  if (/^\d{4}-\d\d-\d\d$/.test(time)) return Date.parse(`${time}T00:00:00Z`)
  // Research intraday rows already carry their UTC instant. Never let the
  // browser's local zone interpret a timestamp without an explicit offset.
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(time) ? Date.parse(time) : NaN
}

/** Vela intraday resolutions are minutes; the existing daily source stays 1D. */
export function toVelaTimeframe(value) {
  if (value === undefined || value === null || value === '') return '1D'
  const timeframe = String(value).trim()
  if (['1d', '1D', 'D', 'day', 'daily', '1日'].includes(timeframe)) return '1D'
  const intraday = /^([1-9]\d*)(m|h)?$/i.exec(timeframe)
  if (intraday) return String(Number(intraday[1]) * (intraday[2]?.toLowerCase() === 'h' ? 60 : 1))
  throw new Error(`不支持的本地行情周期：${timeframe}`)
}

export function toVelaBars(rows) {
  return rows.map(({ date, open, high, low, close, volume }) => ({
    time: toVelaTime(date),
    open,
    high,
    low,
    close,
    volume,
  }))
}

/** Preserve sparse dates as explicit gaps, including isolated latest-only points. */
export function toVelaSeries(series, dates, prefix) {
  const byTime = new Map((series.points ?? []).map((point) => [point.time, point.value]))
  return {
    id: `${prefix}:${series.id}`,
    title: velaSeriesTitle(series),
    paneId: '',
    kind: series.render === 'point' ? 'circles' : 'line',
    points: dates.map((date, index) => ({
      time: toVelaTime(date),
      value: finiteOrNull(series.values ? series.values[index] : byTime.get(date)),
    })),
    style: { color: series.color, width: series.lineWidth ?? 1, lineStyle: series.lineStyle ?? 'solid' },
  }
}

export function buildVelaResearchGroups(model, prefix) {
  return (model?.groups ?? [])
    .filter((group) => group.active)
    .flatMap((group) => {
      const buckets = new Map()
      for (const series of [...group.series, ...(group.guides ?? [])]) {
        // The renderer's current-price line already owns the latest close and its axis label.
        if (group.id === 'price' && series.id === 'mark') continue
        if (
          series.active === false ||
          (!series.centerFormula && !series.points?.some((point) => Number.isFinite(point.value)))
        )
          continue
        // Each price legend owns its actual host command, not the unrelated master band switch.
        const scale = group.id === 'price' ? (series.controls?.at(-1) ?? 'price') : seriesScale(group.id, series)
        if (!buckets.has(scale)) buckets.set(scale, [])
        buckets.get(scale).push(toVelaSeries(series, model.dates, prefix))
      }
      return [...buckets].map(([scale, series]) => ({
        id: `${group.id}.${scale}`,
        groupId: group.id,
        overlayKey: group.id === 'price' ? (scale === 'price' ? null : scale) : group.overlayKey,
        title:
          group.id === 'price'
            ? priceLabel(scale, group.label)
            : buckets.size === 1
              ? group.label
              : `${group.label} · ${scaleLabel(scale)}`,
        overlay: group.id === 'price',
        centerFormula:
          group.id === 'price' ? group.series.find((item) => item.centerFormula === scale)?.centerFormula : null,
        output: { series },
      }))
    })
}

export function resolveBarDurationMs(rows = [], interval = null) {
  if (interval !== undefined && interval !== null && String(interval).trim() !== '') {
    const raw = String(interval).trim()
    if (['1d', '1D', 'D', 'day', 'daily', '1日'].includes(raw)) return 86400000
    const intraday = /^([1-9]\d*)(m|h)?$/i.exec(raw)
    if (intraday) return Number(intraday[1]) * (intraday[2]?.toLowerCase() === 'h' ? 3600000 : 60000)
  }
  if (
    Array.isArray(rows) &&
    rows.length > 0 &&
    rows.every((row) => typeof row?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date))
  ) {
    return 86400000
  }
  if (Array.isArray(rows) && rows.length >= 2) {
    let minDelta = Infinity
    for (let i = 1; i < rows.length; i += 1) {
      const delta = toVelaTime(rows[i]?.date) - toVelaTime(rows[i - 1]?.date)
      if (Number.isFinite(delta) && delta > 0 && delta < minDelta) minDelta = delta
    }
    if (Number.isFinite(minDelta) && minDelta < Infinity) return minDelta
  }
  return 86400000
}

export function buildVelaHostOutput(
  { rows, markers, costPath, overlays, priceScaleHints = [], interval = null, timeframe = null },
  prefix,
) {
  const costByDate = new Map(costPath.map((point) => [point.date, point]))
  const barDurationMs = resolveBarDurationMs(rows, timeframe ?? interval)
  const backgrounds = overlays.regime
    ? rows.flatMap((row, index) => {
        const cost = costByDate.get(row.date)
        if (!Number.isFinite(cost?.upper) || !Number.isFinite(cost?.lower)) return []
        const color =
          row.close > cost.upper
            ? 'rgba(169,50,38,0.45)'
            : row.close < cost.lower
              ? 'rgba(39,79,159,0.45)'
              : 'rgba(14,117,88,0.35)'
        return [
          {
            id: `${prefix}:regime:${index}`,
            paneId: '',
            from: toVelaTime(row.date),
            to: rows[index + 1] ? toVelaTime(rows[index + 1].date) : toVelaTime(row.date) + barDurationMs,
            color,
          },
        ]
      })
    : []
  return {
    backgrounds,
    series: [
      {
        id: `${prefix}:markers`,
        title: 'Lab 回放 / 研究标记',
        paneId: '',
        kind: 'markers',
        markers: markers.map((marker) => ({ ...marker, time: toVelaTime(marker.time), size: 'small' })),
      },
      ...priceScaleSeries(rows, priceScaleHints, prefix),
    ],
  }
}

/** Public per-surface display keeps actual research levels in view without
 * drawing another line or adding fake OHLC data. Missing dates stay null. */
function priceScaleSeries(rows, hints, prefix) {
  if (!hints.length) return []
  const byDate = new Map(hints.map((hint) => [hint.date, hint]))
  return ['min', 'max'].map((field) => ({
    id: `${prefix}:research-viewport:${field}`,
    title: '研究价位视窗',
    paneId: '',
    kind: 'line',
    display: { pane: false, priceScale: true, legend: false, dataWindow: false },
    style: { color: 'transparent', width: 0 },
    points: rows.map((row) => ({
      time: toVelaTime(row.date),
      value: finiteOrNull(byDate.get(row.date)?.[field]),
    })),
  }))
}

function seriesScale(group, series) {
  if (series.scale) return series.scale
  if (group === 'greeks') return series.id.replace(/^bs/, '').toLowerCase()
  if (group === 'lp') return series.id === 'lpValue' ? 'value' : series.id === 'lpCe' ? 'efficiency' : 'ratio'
  return 'shared'
}

function scaleLabel(scale) {
  return (
    { delta: 'Delta', gamma: 'Gamma', theta: 'Theta', value: '价值', efficiency: '效率', ratio: '比例' }[scale] ?? scale
  )
}

function priceLabel(control, fallback) {
  return (
    {
      costBand: '成本带',
      volBand: 'GetDelta 价格带',
      lpBand: 'LP 价格带',
      causalEquilibrium: '价格滤波参考',
      statisticalCenter: '统计回归中心',
      vwapCost: '成交量加权重心（研究）',
      cohortCost: '随机换手存续成本代理',
      supplyDemand: '供需均衡（参数场景）',
      fundamental: '基本面估值（参数场景）',
      entryLine: '入场价',
      strategyOverlay: '策略防守 / 目标轨',
      executionMarkers: '目标 / 失效',
    }[control] ?? fallback
  )
}

function finiteOrNull(value) {
  return Number.isFinite(value) ? value : null
}

export function velaSeriesTitle(series) {
  return ['pct', 'ratio'].includes(series.unit) ? `${series.label}（比例，1=100%）` : series.label
}
