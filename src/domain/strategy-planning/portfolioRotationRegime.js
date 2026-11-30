function positive(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * Compute causal cross-sectional bull/bear breadth across the universe at `date`
 * strictly from signal-bar `barIdx - 1` (never peeking at execution bar `barIdx`).
 */
export function computeCausalUniverseBreadth(prepared, date) {
  let activeAssets = 0
  let bullCount = 0
  let bearCount = 0

  for (const asset of prepared) {
    const curBarIdx = asset.indexByDate.get(date)
    const sigIdx = curBarIdx !== undefined ? curBarIdx - 1 : findLatestBarBefore(asset.rows, date)
    if (sigIdx < 0) continue
    const row = asset.rows[sigIdx]
    const st = asset.states?.[sigIdx]
    if (!row || !st || !positive(row.close) || !positive(st.costAnchor)) continue
    activeAssets += 1

    if (asset.isIntraday && asset.microPath) {
      const micro = asset.microPath[sigIdx]
      const vwap = positive(micro?.utc24hVwap) ?? st.costAnchor
      if (row.close > vwap && !micro?.isWaterfall) bullCount += 1
      else if (row.close < vwap && !micro?.isUnidirectionalBull) bearCount += 1
    } else {
      const macro = asset.macroPath?.[sigIdx]
      if (!macro || !positive(macro.anchor)) continue
      if (row.close > macro.anchor && macro.slope >= 0) bullCount += 1
      else if (row.close < macro.anchor && macro.slope <= 0) bearCount += 1
    }
  }

  if (activeAssets === 0) {
    return { activeAssets: 0, bullBreadth: 0.5, bearBreadth: 0.5 }
  }
  return {
    activeAssets,
    bullBreadth: bullCount / activeAssets,
    bearBreadth: bearCount / activeAssets,
  }
}

function findLatestBarBefore(rows, date) {
  let lo = 0
  let hi = rows.length - 1
  let ans = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (rows[mid].date < date) {
      ans = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return ans
}

/**
 * Causal multi-horizon volatility-adjusted momentum (Sharpe proxy) at `sigIdx`.
 * Positive -> uptrend leader; Negative -> downtrend laggard.
 */
export function computeAssetCausalRsScore(asset, sigIdx) {
  if (!asset || sigIdx < 5) return 0
  const curClose = positive(asset.rows[sigIdx]?.close)
  if (!curClose) return 0
  const st = asset.states?.[sigIdx]
  const sigmaBar = Math.max(
    positive(st?.yangZhangSigmaBar) ?? 0,
    positive(st?.atrPercent) ?? 0,
    positive(st?.annualVol) && positive(asset.barsPerYear) ? st.annualVol / Math.sqrt(asset.barsPerYear) : 0.015,
    0.004,
  )
  const fastWin = Math.min(sigIdx, asset.isIntraday ? 24 : 20)
  const slowWin = Math.min(sigIdx, asset.isIntraday ? 72 : 60)
  const closeFast = positive(asset.rows[sigIdx - fastWin]?.close) ?? curClose
  const closeSlow = positive(asset.rows[sigIdx - slowWin]?.close) ?? curClose

  const fastSharpe = fastWin > 0 ? Math.log(curClose / closeFast) / (sigmaBar * Math.sqrt(fastWin)) : 0
  const slowSharpe = slowWin > 0 ? Math.log(curClose / closeSlow) / (sigmaBar * Math.sqrt(slowWin)) : 0
  return 0.55 * fastSharpe + 0.45 * slowSharpe
}

/**
 * Cross-sectional regime & relative-strength candidate ranker:
 * 1. Market-structure realism: A-share spot never naked-shorts; US/HK spot equities only hedge-short in broad bear tape;
 *    USDT crypto pairs execute 100% symmetric bidirectional breakouts & fades.
 * 2. Symmetric mean-reversion knife-protection: `structural-repair` only buys dips in positive-RS assets when universe
 *    breadth is non-bearish; `overextension-fade` only fades rallies in negative-RS assets when breadth is non-bullish.
 * 3. `vol-breakout` / `session-squeeze-breakout` are never delayed by lagging 60-bar RS so Day-1 trend reversals & bear
 *    breakdowns fire cleanly, while smooth RS * payoff ranking prioritizes strongest leaders when slots compete.
 */
export function evaluateCrossSectionalCandidate({ asset, signal, baseScore, breadth, universeSize }) {
  if (!(baseScore > 0) || !signal) return null
  const isSell = signal.side === 'sell'
  const sigIdx = signal.signalIndex
  const rsScore = computeAssetCausalRsScore(asset, sigIdx)
  const isCrypto = asset.market === '加密' || String(asset.symbol).endsWith('USDT')
  const isSpotCnEquity = asset.market === 'A股' || /^\d{6}$/.test(asset.symbol)

  if (isSell && isSpotCnEquity) return null
  if (isSell && !isCrypto && universeSize >= 4 && breadth.bearBreadth < 0.55) return null

  if (universeSize >= 4 && breadth.activeAssets >= 3) {
    if (signal.leg === 'structural-repair') {
      if (breadth.bearBreadth >= 0.42 || rsScore < 0.05) return null
    } else if (signal.leg === 'overextension-fade') {
      if (breadth.bullBreadth >= 0.42 || rsScore > -0.05) return null
    } else if (!isSell && breadth.bearBreadth >= 0.65 && rsScore < 0) {
      return null
    } else if (isSell && breadth.bullBreadth >= 0.65 && rsScore > 0) {
      return null
    }
  }

  const alignedRs = isSell ? -rsScore : rsScore
  const stop = positive(signal.stopPrice)
  const close = positive(signal.signalClose)
  const refTarget = positive(signal.targetPrice) ?? positive(signal.displayTarget)
  let payoffBoost = 1
  if (stop && close && refTarget) {
    const risk = Math.max(Math.abs(close - stop), close * 0.005)
    const reward = Math.max(0, isSell ? close - refTarget : refTarget - close)
    payoffBoost = Math.max(0.7, Math.min(1.55, Math.sqrt(reward / (2.0 * risk))))
  }

  const rsMultiplier = 1 + 0.4 * Math.tanh(alignedRs * 0.6)
  const adverseBreadth = isSell ? breadth.bullBreadth : breadth.bearBreadth
  const regimeScale = adverseBreadth >= 0.5 ? 0.65 : 1.0

  return {
    adjustedBaseScore: baseScore * payoffBoost * rsMultiplier,
    riskScale: regimeScale,
    rsScore,
  }
}
