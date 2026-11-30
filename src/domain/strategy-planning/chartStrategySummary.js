const MAX_MARKERS = 96
const MAX_LABELLED_EXITS = 8

export function buildStrategyMarkers({ trades, activePosition, pendingSignal, rows }) {
  const out = []
  const recentTrades = trades.slice(-Math.floor(MAX_MARKERS / 2))
  const labelStart = Math.max(0, recentTrades.length - MAX_LABELLED_EXITS)

  recentTrades.forEach((trade, idx) => {
    const isBuy = trade.side === 'buy'
    const isLp = trade.leg === 'lp-carry-range'
    const showLabel = idx >= labelStart
    out.push({
      time: trade.entryDate,
      position: isBuy ? 'belowBar' : 'aboveBar',
      shape: isLp ? 'circle' : isBuy ? 'arrowUp' : 'arrowDown',
      color: isLp ? '#38bdf8' : isBuy ? '#10b981' : '#f59e0b',
      ...(showLabel ? { text: trade.legLabel } : {}),
      id: `strat-in-${idx}`,
    })
    const win = trade.netReturn >= 0
    out.push({
      time: trade.exitDate,
      position: win ? 'aboveBar' : 'belowBar',
      shape: 'circle',
      color: win ? '#10b981' : '#ef4444',
      ...(showLabel ? { text: `${win ? '+' : ''}${(trade.netReturn * 100).toFixed(1)}%` } : {}),
      id: `strat-out-${idx}`,
    })
  })

  if (activePosition) {
    const isBuy = activePosition.side === 'buy'
    const isLp = activePosition.leg === 'lp-carry-range'
    out.push({
      time: activePosition.entryDate,
      position: isBuy ? 'belowBar' : 'aboveBar',
      shape: isLp ? 'circle' : isBuy ? 'arrowUp' : 'arrowDown',
      color: isLp ? '#38bdf8' : isBuy ? '#10b981' : '#f59e0b',
      text: `${activePosition.legLabel}持仓`,
      id: 'strat-active-entry',
    })
  } else if (pendingSignal && rows.length) {
    const isBuy = pendingSignal.side === 'buy'
    out.push({
      time: pendingSignal.signalDate,
      position: isBuy ? 'belowBar' : 'aboveBar',
      shape: isBuy ? 'arrowUp' : 'arrowDown',
      color: '#38bdf8',
      text: `信号:${pendingSignal.legLabel}`,
      id: 'strat-pending-signal',
    })
  }
  return out
}

export function summarizeTrades({
  trades,
  realizedEquity,
  maxDrawdown,
  activePosition,
  pendingSignal,
  feeRate,
  strategyPath = null,
  rows = null,
}) {
  const closedCount = trades.length
  const wins = trades.filter((t) => t.netReturn > 0)
  const losses = trades.filter((t) => t.netReturn <= 0)
  const grossWinSum = wins.reduce((s, t) => s + t.netReturn, 0)
  const grossLossAbs = Math.abs(losses.reduce((s, t) => s + t.netReturn, 0))
  const avgNetReturn = closedCount > 0 ? trades.reduce((s, t) => s + t.netReturn, 0) / closedCount : null
  const expectancyBps = avgNetReturn !== null ? avgNetReturn * 10000 : null

  let oosNetReturn = null
  let oosTradeCount = 0
  let oosExpectancyBps = null
  if (Array.isArray(strategyPath) && Array.isArray(rows) && rows.length >= 30 && strategyPath.length === rows.length) {
    const splitIdx = Math.floor(rows.length * 0.5)
    const splitDate = String(rows[splitIdx]?.date ?? '')
    const oosTrades = trades.filter((t) => String(t.entryDate) >= splitDate)
    oosTradeCount = oosTrades.length
    oosExpectancyBps =
      oosTradeCount > 0 ? (oosTrades.reduce((s, t) => s + t.netReturn, 0) / oosTradeCount) * 10000 : null
    const spanning = trades.some((t) => String(t.entryDate) < splitDate && String(t.exitDate) >= splitDate)
    const baseEq = positive(strategyPath[splitIdx - 1]?.strategyEquity)
    const endEq = positive(strategyPath.at(-1)?.strategyEquity)
    if (!spanning && baseEq && endEq) {
      oosNetReturn = endEq / baseEq - 1
    } else {
      oosNetReturn = oosTrades.reduce((eq, t) => eq * (1 + (Number.isFinite(t.netReturn) ? t.netReturn : 0)), 1) - 1
    }
  }

  return {
    closedCount,
    winCount: wins.length,
    lossCount: losses.length,
    winRate: closedCount > 0 ? wins.length / closedCount : null,
    profitFactor: grossLossAbs > 0 ? grossWinSum / grossLossAbs : wins.length > 0 ? Infinity : null,
    totalNetReturn: realizedEquity - 1,
    avgNetReturn,
    expectancyBps,
    oosNetReturn,
    oosTradeCount,
    oosExpectancyBps,
    maxDrawdown,
    feeRate,
    liveState: activePosition ? 'in-position' : pendingSignal ? 'signal-ready' : 'waiting',
  }
}

export function buildStrategyDiagnostics({ strategyPath, latestSignal, activePosition, resonance, trades }) {
  const lastPoint = Array.isArray(strategyPath) && strategyPath.length ? strategyPath.at(-1) : null
  const lastTrade = Array.isArray(trades) && trades.length ? trades.at(-1) : null
  const source = latestSignal ?? activePosition ?? lastTrade ?? null
  return {
    horizonBars: positive(source?.horizonBars) ?? positive(source?.horizonSessions) ?? null,
    halfLifeBars: positive(source?.halfLifeBars) ?? positive(source?.halfLifeSessions) ?? null,
    netCarryPerBar: finiteOrNull(lastPoint?.netCarryPerBar),
    curvatureBleedPerBar: finiteOrNull(lastPoint?.curvatureBleedPerBar),
    carryToBleedRatio: finiteOrNull(lastPoint?.carryToBleedRatio),
    mode: lastPoint?.mode ?? null,
    rungs: Array.isArray(source?.rungs) ? source.rungs : [],
    slotImpliedVolQuantile: finiteOrNull(source?.slotImpliedVolQuantile),
    slotVolumeRatio: finiteOrNull(source?.slotVolumeRatio),
    resonance: resonance ?? source?.resonance ?? lastPoint?.resonance ?? null,
  }
}

export function emptyStrategyResult(id, meta) {
  return {
    active: false,
    status: id === 'off' ? 'off' : 'missing-input',
    strategyId: id,
    label: meta.label,
    shortLabel: meta.shortLabel,
    role: meta.role,
    feeRate: 0.001,
    intrabarPolicy: 'stop-first-conservative-when-both-hit',
    claimClass: 'scenario-proxy',
    executionAuthority: 'none',
    trades: [],
    activePosition: null,
    latestSignal: null,
    diagnostics: null,
    strategyPath: [],
    markers: [],
    summary: {
      closedCount: 0,
      winCount: 0,
      lossCount: 0,
      winRate: null,
      profitFactor: null,
      totalNetReturn: 0,
      avgNetReturn: null,
      expectancyBps: null,
      oosNetReturn: null,
      oosTradeCount: 0,
      oosExpectancyBps: null,
      maxDrawdown: 0,
      feeRate: 0.001,
      liveState: 'off',
    },
  }
}

function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function finiteOrNull(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
