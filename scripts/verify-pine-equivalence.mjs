// Independent JS twin of bl-esw-pinbar-market-lab.pine (supports both default v2.1 Exact and v1 Legacy Parity).
// Kept independent from src/domain/ helpers so equivalence tests detect real drift instead of tautologies.

import { pathToFileURL } from 'node:url'

export const DEFAULTS = {
  engine_mode: 'v2.1 Exact',
  cost_half_life: 16,
  yz_half_life: 16,
  trading_sessions_per_year: 365,
  delta_slope: 0.3,
  iv_override: 0,
  min_mr_tstat: 1.5,
  delta_band_mode: 'Auto',
  lp_range_width: 0.1,
  lp_skew: 1,
  profile: 'Balanced',
  auto_adapt: false,
  relax_mode: false,
}

export function derivePineWindows(prefixSize) {
  const prefix_n = Math.max(1, Math.floor(Number(prefixSize) || 1))
  const cost_window = Math.max(5, Math.floor(Math.sqrt(prefix_n)))
  const recent_window = Math.max(3, Math.floor(Math.sqrt(cost_window)))
  return { prefix_n, cost_window, recent_window, vol_window: cost_window }
}

function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
}

function sampleStdev(values) {
  if (values.length < 2) return 0
  const average = mean(values)
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1))
}

function vwapTypical(rows) {
  if (!rows.length) return 0
  const totalVolume = rows.reduce((sum, row) => sum + row.volume, 0)
  if (totalVolume <= 0) return mean(rows.map((row) => (row.high + row.low + row.close) / 3))
  return rows.reduce((sum, row) => sum + ((row.high + row.low + row.close) / 3) * row.volume, 0) / totalVolume
}

function returnsThrough(rows, index, window) {
  const start = Math.max(1, index - window + 1)
  const values = []
  for (let i = start; i <= index; i += 1) {
    const previous = rows[i - 1]?.close
    const current = rows[i]?.close
    if (previous > 0 && current > 0) values.push(Math.log(current / previous))
  }
  return values
}

function legacyCostAt(rows, index, windows) {
  const end = index + 1
  const anchorRows = rows.slice(Math.max(0, end - windows.cost_window), end)
  const bandRows = rows.slice(Math.max(0, end - windows.cost_window - 1), end)
  const anchor = vwapTypical(anchorRows)
  const returns = bandRows.slice(1).map((row, offset) => Math.log(row.close / bandRows[offset].close))
  const volEstimate = sampleStdev(returns) * Math.sqrt(Math.min(windows.recent_window, returns.length || 1))
  const bandWidth = Math.max(volEstimate, Math.max(volEstimate * 0.25, 0.005))
  return {
    anchor,
    lower: anchor * (1 - bandWidth),
    upper: anchor * (1 + bandWidth),
    bandWidth,
  }
}

function trueRangeAt(rows, index) {
  if (index < 1) return 0
  const row = rows[index]
  const previous = rows[index - 1].close
  return Math.max(row.high - row.low, Math.abs(row.high - previous), Math.abs(row.low - previous))
}

function legacyPrefixStates(rows, tradingSessionsPerYear) {
  return rows.map((row, index) => {
    const windows = derivePineWindows(index + 1)
    const cost = legacyCostAt(rows, index, windows)
    const returns = returnsThrough(rows, index, windows.vol_window)
    const annual_vol = returns.length >= 5 ? sampleStdev(returns) * Math.sqrt(tradingSessionsPerYear) : 0
    const atrStart = Math.max(1, index - windows.recent_window + 1)
    const atrValues = []
    for (let cursor = atrStart; cursor <= index; cursor += 1) atrValues.push(trueRangeAt(rows, cursor))
    const atr = mean(atrValues)
    const cost_distance = cost.anchor > 0 ? (row.close - cost.anchor) / cost.anchor : NaN
    return {
      ...windows,
      n_eff: windows.cost_window,
      k_yz: 0,
      ...cost,
      annual_vol,
      atr_pct: row.close > 0 ? atr / row.close : 0,
      cost_distance,
    }
  })
}

function v2ExactPrefixStates(rows, opts) {
  const betaCost = Math.pow(2, -1 / Math.max(2, opts.cost_half_life))
  const betaCostSq = betaCost * betaCost
  const recentHl = Math.max(2, Math.sqrt(opts.cost_half_life))
  const betaRecent = Math.pow(2, -1 / recentHl)
  const recentAtrAlpha = 1 - betaRecent

  const betaYz = Math.pow(2, -1 / Math.max(2, opts.yz_half_life))
  const betaYzSq = betaYz * betaYz
  const betaYzCb = betaYzSq * betaYz

  let sW = 0,
    sW2 = 0,
    sWP = 0,
    e1 = 0,
    e2 = 0,
    eP = 0
  let ewmaAtr = 0,
    hadAtr = false
  let wO = 0,
    w2O = 0,
    meanO = 0,
    m2O = 0
  let wC = 0,
    w2C = 0,
    w3C = 0,
    meanC = 0,
    m2C = 0,
    rsEwma = 0

  return rows.map((row, index) => {
    const typical = (row.high + row.low + row.close) / 3
    const vol = Number.isFinite(row.volume) && row.volume > 0 ? row.volume : 0
    sW = betaCost * sW + vol
    sW2 = betaCostSq * sW2 + vol * vol
    sWP = betaCost * sWP + vol * typical
    e1 = betaCost * e1 + 1
    e2 = betaCostSq * e2 + 1
    eP = betaCost * eP + typical

    const useVol = sW > 0 && sW2 > 0
    const anchor = useVol ? sWP / sW : e1 > 0 ? eP / e1 : typical
    const n_eff = useVol ? (sW * sW) / sW2 : e2 > 0 ? (e1 * e1) / e2 : 1

    if (index > 0) {
      const tr = trueRangeAt(rows, index)
      ewmaAtr = !hadAtr ? tr : (1 - recentAtrAlpha) * ewmaAtr + recentAtrAlpha * tr
      hadAtr = true
    }

    const effHigh = Math.max(row.high, row.open, row.close)
    const effLow = Math.min(row.low, row.open, row.close)
    const u = row.open > 0 ? Math.log(effHigh / row.open) : 0
    const d = row.open > 0 ? Math.log(effLow / row.open) : 0
    const c = row.open > 0 ? Math.log(row.close / row.open) : 0
    const rs = Math.max(0, u * (u - c) + d * (d - c))

    if (index > 0 && rows[index - 1].close > 0 && row.open > 0) {
      const o = Math.log(row.open / rows[index - 1].close)
      wO = betaYz * wO + 1
      w2O = betaYzSq * w2O + 1
      const dO = o - meanO
      meanO += dO / wO
      m2O = betaYz * m2O + dO * (o - meanO)
    } else {
      wO *= betaYz
      w2O *= betaYzSq
      m2O *= betaYz
    }

    wC = betaYz * wC + 1
    w2C = betaYzSq * w2C + 1
    w3C = betaYzCb * w3C + 1
    const dC = c - meanC
    meanC += dC / wC
    m2C = betaYz * m2C + dC * (c - meanC)
    rsEwma = betaYz * rsEwma + rs

    const nTimeO = w2O > 0 ? (wO * wO) / w2O : 0
    const nTimeC = w2C > 0 ? (wC * wC) / w2C : 0
    const overnightVar = nTimeO > 1 && wO > 0 ? Math.max(0, (nTimeO / (nTimeO - 1)) * (m2O / wO)) : 0
    const openCloseVar = nTimeC > 1 && wC > 0 ? Math.max(0, (nTimeC / (nTimeC - 1)) * (m2C / wC)) : 0
    const rsVar = wC > 0 ? Math.max(0, rsEwma / wC) : 0

    const s2 = wC > 0 ? w2C / (wC * wC) : 1
    const s3 = wC > 0 ? w3C / (wC * wC * wC) : 1
    const rsTerm = 0.34 * s2 * (1 - s2) * (1 - s2)
    const ocTrace = Math.max(0, s2 - 2 * s3 + s2 * s2)
    const denom = rsTerm + 2 * ocTrace
    const k_yz = s2 > 0 && s2 < 1 - 1e-12 && denom > 0 ? Math.max(0, Math.min(1, rsTerm / denom)) : 0

    const varBar = Math.max(0, overnightVar + k_yz * openCloseVar + (1 - k_yz) * rsVar)
    const sigmaBar = Math.sqrt(varBar)
    const modelVol = sigmaBar * Math.sqrt(opts.trading_sessions_per_year)
    const annual_vol = opts.iv_override > 0 ? opts.iv_override : modelVol

    const cost_window = Math.max(5, Math.round(n_eff))
    const recent_window = Math.max(3, Math.floor(Math.sqrt(cost_window)))
    const bandWidth = Math.max(sigmaBar * Math.sqrt(recent_window), 0.005)
    const lower = anchor * (1 - bandWidth)
    const upper = anchor * (1 + bandWidth)
    const cost_distance = anchor > 0 ? (row.close - anchor) / anchor : NaN

    return {
      prefix_n: index + 1,
      cost_window,
      recent_window,
      vol_window: Math.max(5, recent_window),
      n_eff,
      k_yz,
      anchor,
      lower,
      upper,
      bandWidth,
      annual_vol,
      atr_pct: row.close > 0 ? ewmaAtr / row.close : 0,
      cost_distance,
    }
  })
}

function expandingAr1ThroughOrigin(states) {
  if (states.length < 5) return { rho: NaN, kappa_p_adj: NaN, half_life_sessions: NaN, valid: false }
  let sumXY = 0
  let sumX2 = 0
  for (let index = 1; index < states.length; index += 1) {
    const current = states[index].cost_distance
    const previous = states[index - 1].cost_distance
    if (!Number.isFinite(current) || !Number.isFinite(previous)) continue
    sumXY += current * previous
    sumX2 += previous * previous
  }
  const rho = sumX2 > 0 ? sumXY / sumX2 : 0
  const valid = rho > 0 && rho < 1
  const half_life_sessions = valid ? Math.log(2) / -Math.log(rho) : NaN
  return { rho, kappa_p_adj: valid ? -Math.log(rho) : NaN, half_life_sessions, valid }
}

function v2OrthogonalStambaughMr(rows, states, minTStat = 1.5) {
  const n = rows.length
  if (n < 12) return { rho: NaN, kappa_p_adj: NaN, half_life_sessions: NaN, valid: false }
  const nEff = states.at(-1)?.n_eff ?? 16
  const lookback = Math.min(n, Math.max(48, Math.round(nEff * 4)))
  const start = n - lookback
  const T = lookback - 1
  if (T < 5) return { rho: NaN, kappa_p_adj: NaN, half_life_sessions: NaN, valid: false }

  let sumX = 0,
    sumYP = 0,
    sumYA = 0
  for (let i = start + 1; i < n; i += 1) {
    sumX += Math.log(rows[i - 1].close / states[i - 1].anchor)
    sumYP += Math.log(rows[i].close / rows[i - 1].close)
    sumYA += Math.log(states[i].anchor / states[i - 1].anchor)
  }
  const xBar = sumX / T
  const yPBar = sumYP / T
  const yABar = sumYA / T

  let sxx = 0,
    sxP = 0,
    sxA = 0,
    sPP = 0,
    sAA = 0,
    sPA = 0
  for (let i = start + 1; i < n; i += 1) {
    const dx = Math.log(rows[i - 1].close / states[i - 1].anchor) - xBar
    const dyP = Math.log(rows[i].close / rows[i - 1].close) - yPBar
    const dyA = Math.log(states[i].anchor / states[i - 1].anchor) - yABar
    sxx += dx * dx
    sxP += dx * dyP
    sxA += dx * dyA
    sPP += dyP * dyP
    sAA += dyA * dyA
    sPA += dyP * dyA
  }
  if (!(sxx > 1e-18)) return { rho: 1, kappa_p_adj: 0, half_life_sessions: NaN, valid: false }

  const kp = -sxP / sxx
  const ka = sxA / sxx
  const muA = yABar - ka * xBar
  const sseP = Math.max(0, sPP - (sxP * sxP) / sxx)
  const sseA = Math.max(0, sAA - (sxA * sxA) / sxx)
  const ssePA = sPA - (sxP * sxA) / sxx
  const tStatP = T > 2 && sseP > 1e-18 ? kp / Math.sqrt(sseP / ((T - 2) * sxx)) : kp > 0 ? Infinity : 0

  const rhoState = Math.max(-0.999, Math.min(1.5, 1 - (kp + ka)))
  const sseU = Math.max(0, sseP - 2 * ssePA + sseA)
  const noiseScale = Math.max(sseP + sseA, sxx, 1e-30)
  const gammaPu = T > 3 && sseU > 1e-16 * noiseScale ? Math.max(-4, Math.min(4, (sseP - ssePA) / sseU)) : 0
  const kendallBias = T > 3 && sseU > 1e-16 * noiseScale ? (1 + 3 * rhoState) / (T - 3) : 0
  const kpAdj = kp - gammaPu * kendallBias
  const rho = Math.exp(-kpAdj)

  const lastDev = Math.log(rows[n - 1].close / states[n - 1].anchor)
  const refDev = Math.abs(lastDev) > 1e-12 ? lastDev : xBar
  const sigmaX = Math.sqrt(sxx / T)
  const sameDir = (refDev < 0 && muA < 0) || (refDev > 0 && muA > 0)
  const anchorCollapse = sameDir && (kpAdj <= 0 || Math.abs(muA) >= kpAdj * Math.max(Math.abs(refDev), sigmaX, 1e-6))
  const valid = kp < 1 && kpAdj > 0 && kpAdj < 1 && !anchorCollapse && tStatP >= minTStat
  return {
    rho,
    kappa_p_adj: kpAdj,
    half_life_sessions: valid ? Math.log(2) / kpAdj : NaN,
    valid,
    anchorCollapse,
  }
}

function resolveCycleStart(rows, states) {
  const pointIndex = rows.length - 1
  const row = rows[pointIndex]
  const state = states[pointIndex]
  const side = row.close > state.anchor ? 'short' : 'long'
  const target_price = side === 'short' ? state.upper : state.lower
  const target_source = side === 'short' ? 'adaptive-cost-upper' : 'adaptive-cost-lower'
  const windowStart = Math.max(0, pointIndex - state.cost_window + 1)
  let windowExtreme = null

  for (let cursor = windowStart; cursor <= pointIndex; cursor += 1) {
    const candidate = candleExtreme(rows[cursor], cursor, side)
    if (!candidate) continue
    if (
      !windowExtreme ||
      (side === 'long' ? candidate.price <= windowExtreme.price : candidate.price >= windowExtreme.price)
    ) {
      windowExtreme = candidate
    }
  }

  if (validStructure(windowExtreme?.price, target_price, state.anchor, side)) {
    return {
      ...windowExtreme,
      side,
      target_price,
      target_source,
      source: side === 'long' ? 'adaptive-cost-window-low-extreme' : 'adaptive-cost-window-high-extreme',
    }
  }

  for (let cursor = pointIndex; cursor >= 0; cursor -= 1) {
    const candidate = candleExtreme(rows[cursor], cursor, side)
    const boundary = positive(side === 'long' ? states[cursor]?.lower : states[cursor]?.upper)
    if (!candidate || !crossesBoundary(candidate.price, boundary, side)) continue
    if (!validStructure(candidate.price, target_price, state.anchor, side)) continue
    return {
      ...candidate,
      side,
      target_price,
      target_source,
      source: side === 'long' ? 'recent-dynamic-lower-crossing' : 'recent-dynamic-upper-crossing',
    }
  }

  return {
    ...windowExtreme,
    side,
    target_price,
    target_source,
    source: side === 'long' ? 'adaptive-cost-window-low-extreme' : 'adaptive-cost-window-high-extreme',
  }
}

function candleExtreme(row, index, side) {
  const price = positive(side === 'long' ? row?.low : row?.high)
  return price === null ? null : { price, date: row?.date ?? null, index }
}

function validStructure(cycleStartPrice, targetPrice, anchorPrice, side) {
  if (![cycleStartPrice, targetPrice, anchorPrice].every(Number.isFinite)) return false
  return side === 'short'
    ? cycleStartPrice > targetPrice && targetPrice > anchorPrice
    : cycleStartPrice < targetPrice && targetPrice < anchorPrice
}

function crossesBoundary(price, boundary, side) {
  if (![price, boundary].every(Number.isFinite)) return false
  return side === 'short' ? price > boundary : price < boundary
}

function positive(value) {
  const next = Number(value)
  return Number.isFinite(next) && next > 0 ? next : null
}

function getDeltaBand({ entryPrice, horizonSessions, iv, deltaSlope, tradingSessionsPerYear, isLegacy }) {
  const wave = iv * Math.sqrt(horizonSessions / (tradingSessionsPerYear * 2 * Math.PI))
  if (!(entryPrice > 0 && horizonSessions > 0 && iv > 0 && wave > 0 && (!isLegacy || wave < 1))) return null
  const longRatio = isLegacy ? ((1 + wave) / (1 - wave)) ** 2 : Math.exp(Math.min(4 * wave, 50))
  const longCost = (entryPrice * (deltaSlope * longRatio - deltaSlope + 1) ** 2) / longRatio
  if (isLegacy) {
    const shortRatio = 1 / longRatio
    const shortCost = (entryPrice * (deltaSlope * shortRatio - deltaSlope + 1) ** 2) / shortRatio
    return {
      wave,
      long_cost: longCost,
      long_high: longCost * longRatio,
      long_low: longCost / longRatio,
      short_cost: shortCost,
      short_high: shortCost / shortRatio,
      short_low: shortCost * shortRatio,
    }
  }
  const shortCost = (entryPrice * ((1 - deltaSlope) * longRatio + deltaSlope) ** 2) / longRatio
  return {
    wave,
    long_cost: longCost,
    long_high: longCost * longRatio,
    long_low: longCost / longRatio,
    short_cost: shortCost,
    short_high: shortCost * longRatio,
    short_low: shortCost / longRatio,
  }
}

function normCdfAbs(x) {
  const a1 = 0.254829592
  const a2 = -0.284496736
  const a3 = 1.421413741
  const a4 = -1.453152027
  const a5 = 1.061405429
  const p = 0.3275911
  const sign = x >= 0 ? 1 : -1
  const abs = Math.abs(x)
  const t = 1 / (1 + p * abs)
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-abs * abs)
  return 0.5 * (1 + sign * y)
}

export function pineEquivalent(rows, inputs = {}) {
  if (!Array.isArray(rows) || rows.length < 2) throw new Error('pineEquivalent 需要至少 2 根 K 线')
  const opts = { ...DEFAULTS, ...inputs }
  const isLegacy = opts.engine_mode === 'v1 Legacy Parity'
  const states = isLegacy
    ? legacyPrefixStates(rows, opts.trading_sessions_per_year).map((s) => ({
        ...s,
        annual_vol: opts.iv_override > 0 ? opts.iv_override : s.annual_vol,
      }))
    : v2ExactPrefixStates(rows, opts)
  const last = rows.at(-1)
  const state = states.at(-1)
  const mr = isLegacy ? expandingAr1ThroughOrigin(states) : v2OrthogonalStambaughMr(rows, states, opts.min_mr_tstat)
  const cycleStart = resolveCycleStart(rows, states)
  const direction = cycleStart.side === 'short' ? -1 : 1
  const anchorGap = (state.anchor - cycleStart.price) * direction
  const targetGap = (cycleStart.target_price - cycleStart.price) * direction
  const recovery_fraction = anchorGap !== 0 ? targetGap / anchorGap : NaN
  const recoveryValid = anchorGap > 0 && targetGap > 0 && recovery_fraction > 0 && recovery_fraction < 1
  const formula_horizon_raw_sessions =
    mr.valid && recoveryValid ? mr.half_life_sessions * (Math.log(1 / (1 - recovery_fraction)) / Math.log(2)) : NaN
  const formula_horizon_sessions = formula_horizon_raw_sessions > 0 ? Math.ceil(formula_horizon_raw_sessions) : NaN
  const volValid = (isLegacy ? rows.length >= 6 : rows.length >= 2) && state.annual_vol > 0
  const formula_ready = Number.isFinite(formula_horizon_sessions) && volValid
  const delta = formula_ready
    ? getDeltaBand({
        entryPrice: state.anchor,
        horizonSessions: formula_horizon_sessions,
        iv: state.annual_vol,
        deltaSlope: opts.delta_slope,
        tradingSessionsPerYear: opts.trading_sessions_per_year,
        isLegacy,
      })
    : null
  const period_vol = delta
    ? state.annual_vol * Math.sqrt(formula_horizon_sessions / opts.trading_sessions_per_year)
    : NaN
  const z_score = period_vol > 0 ? state.cost_distance / period_vol : NaN
  const zAbs = Math.abs(z_score)
  const match_pct = Number.isFinite(zAbs)
    ? zAbs >= 8
      ? 1
      : Math.max(0, Math.min(1, 2 * normCdfAbs(zAbs / Math.sqrt(2)) - 1))
    : NaN

  return {
    engine_mode: opts.engine_mode,
    prefix_n: state.prefix_n,
    n_eff: state.n_eff,
    k_yz: state.k_yz,
    cost_window: state.cost_window,
    recent_window: state.recent_window,
    vol_window: state.vol_window,
    cost_anchor: state.anchor,
    cost_low: state.lower,
    cost_high: state.upper,
    band_width: state.bandWidth,
    annual_vol: state.annual_vol,
    atr_pct: state.atr_pct,
    cost_distance: state.cost_distance,
    rho: mr.rho,
    kappa_p_adj: mr.kappa_p_adj,
    half_life_sessions: mr.half_life_sessions,
    side: cycleStart.side,
    target_price: cycleStart.target_price,
    target_source: cycleStart.target_source,
    cycle_start_price: cycleStart.price,
    cycle_start_source: cycleStart.source,
    cycle_start_date: cycleStart.date,
    cycle_start_index: cycleStart.index,
    cycle_start_lookback_sessions: rows.length - 1 - cycleStart.index,
    anchor_gap: anchorGap,
    target_gap: targetGap,
    recovery_fraction,
    formula_horizon_raw_sessions,
    formula_horizon_sessions,
    formula_ready: Boolean(delta),
    signals_enabled: Boolean(delta),
    long_cost: delta?.long_cost ?? NaN,
    long_high: delta?.long_high ?? NaN,
    long_low: delta?.long_low ?? NaN,
    short_cost: delta?.short_cost ?? NaN,
    short_high: delta?.short_high ?? NaN,
    short_low: delta?.short_low ?? NaN,
    z_score,
    period_vol,
    match_pct,
    lp_lower: state.anchor * Math.max(1 - opts.lp_range_width, 0.001),
    lp_upper: state.anchor * (1 + opts.lp_range_width * opts.lp_skew),
    last_close: last.close,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log('pineEquivalent ready (v2.1 Exact + v1 Legacy Parity)')
}
