#!/usr/bin/env python3
"""Independent Python formula checks against the JS domain implementation (v2 First-Principles)."""

from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOL = 1e-5


def normal_pdf(x: float) -> float:
    return math.exp(-0.5 * x * x) / math.sqrt(2 * math.pi)


def normal_cdf(x: float) -> float:
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def get_delta_bands(
    entry_price: float,
    formula_horizon_sessions: float,
    iv: float,
    delta_slope: float,
    tdpy: float,
    z: float = 1.0,
) -> dict:
    e_t = math.sqrt(formula_horizon_sessions / (tdpy * 2 * math.pi))
    omega = iv * e_t
    ratio = math.exp(4.0 * omega) * z
    long_cost = entry_price * (delta_slope * ratio - delta_slope + 1) ** 2 / ratio
    short_ratio = 1.0 / ratio
    short_cost = entry_price * (delta_slope * short_ratio - delta_slope + 1) ** 2 / short_ratio
    long_curv = -math.sqrt(long_cost * ratio) / (2 * (ratio - 1) * (entry_price ** 1.5))
    return {
        "omega": omega,
        "ratio": ratio,
        "longLow": long_cost / ratio,
        "longCost": long_cost,
        "longHigh": long_cost * ratio,
        "longCurvature": long_curv,
        "shortLow": short_cost * short_ratio,
        "shortCost": short_cost,
        "shortHigh": short_cost / short_ratio,
    }


def get_pade_delta_bands(
    entry_price: float,
    formula_horizon_sessions: float,
    iv: float,
    delta_slope: float,
    tdpy: float,
) -> dict:
    e_t = math.sqrt(formula_horizon_sessions / (tdpy * 2 * math.pi))
    wave = iv * e_t
    ratio = ((1 + wave) / (1 - wave)) ** 2
    long_cost = entry_price * (delta_slope * ratio - delta_slope + 1) ** 2 / ratio
    return {"longLow": long_cost / ratio, "longCost": long_cost, "longHigh": long_cost * ratio}


def invert_delta_band(
    lower_price: float,
    upper_price: float,
    entry_price: float,
    formula_horizon_sessions: float,
    tdpy: float,
    z: float = 1.0,
) -> dict:
    ratio = math.sqrt(upper_price / lower_price)
    omega = 0.25 * math.log(ratio / z)
    time_scale = math.sqrt(formula_horizon_sessions / (tdpy * 2 * math.pi))
    implied_vol = omega / time_scale
    implied_slope = max(0.0, min(1.0, (math.sqrt(upper_price / entry_price) - 1) / (ratio - 1)))
    return {
        "impliedVol": implied_vol,
        "impliedDeltaSlope": implied_slope,
        "impliedAnchor": math.sqrt(lower_price * upper_price),
    }


def concentrated_lp_value(price: float, cost: float, ratio: float) -> float:
    low = cost / ratio
    high = cost * ratio
    if price <= low:
        return price
    if price >= high:
        return cost
    return (2 * math.sqrt(price * cost * ratio) - price - cost) / (ratio - 1)


def concentrated_lp_derivative(price: float, cost: float, ratio: float) -> float:
    low = cost / ratio
    high = cost * ratio
    if price <= low:
        return 1.0
    if price >= high:
        return 0.0
    return (math.sqrt(cost * ratio / price) - 1) / (ratio - 1)


def exact_bregman_loss(price: float, next_price: float, cost: float, ratio: float) -> float:
    v0 = concentrated_lp_value(price, cost, ratio)
    dv0 = concentrated_lp_derivative(price, cost, ratio)
    v1 = concentrated_lp_value(next_price, cost, ratio)
    return max(0.0, v0 + dv0 * (next_price - price) - v1)


def compute_yang_zhang_volatility(rows: list[dict], bars_per_year: float) -> dict:
    o_vals, c_vals, rs_vals = [], [], []
    prev_close = None
    for row in rows:
        o_p, h_p, l_p, c_p = row["open"], row["high"], row["low"], row["close"]
        if prev_close is not None and prev_close > 0 and o_p > 0:
            o_vals.append(math.log(o_p / prev_close))
        if o_p > 0 and c_p > 0:
            u = math.log(max(h_p, o_p, c_p) / o_p)
            d = math.log(min(l_p, o_p, c_p) / o_p)
            c = math.log(c_p / o_p)
            c_vals.append(c)
            rs_vals.append(max(0.0, u * (u - c) + d * (d - c)))
        if c_p > 0:
            prev_close = c_p
    def sample_var(xs: list[float]) -> float:
        if len(xs) < 2:
            return 0.0
        m = sum(xs) / len(xs)
        return sum((x - m) ** 2 for x in xs) / (len(xs) - 1)
    n_c = len(c_vals)
    k = 0.34 / (1.34 + (n_c + 1) / (n_c - 1)) if n_c > 1 else 0.0
    var_bar = max(0.0, sample_var(o_vals) + k * sample_var(c_vals) + (1 - k) * (sum(rs_vals) / n_c))
    return {"sigmaBar": math.sqrt(var_bar), "annualVol": math.sqrt(var_bar * bars_per_year), "k": k}


def decompose_anchored_mr(prices: list[float], anchors: list[float]) -> dict:
    pairs = [
        (math.log(prices[i - 1] / anchors[i - 1]), math.log(prices[i] / prices[i - 1]), math.log(anchors[i] / anchors[i - 1]))
        for i in range(1, len(prices))
    ]
    t = len(pairs)
    xb = sum(p[0] for p in pairs) / t
    ypb = sum(p[1] for p in pairs) / t
    yab = sum(p[2] for p in pairs) / t
    sxx = sum((p[0] - xb) ** 2 for p in pairs)
    sxp = sum((p[0] - xb) * (p[1] - ypb) for p in pairs)
    sxa = sum((p[0] - xb) * (p[2] - yab) for p in pairs)
    spp = sum((p[1] - ypb) ** 2 for p in pairs)
    saa = sum((p[2] - yab) ** 2 for p in pairs)
    spa = sum((p[1] - ypb) * (p[2] - yab) for p in pairs)
    kappa_p = -sxp / sxx
    kappa_a = sxa / sxx
    sse_p = max(0.0, spp - (sxp * sxp) / sxx)
    sse_a = max(0.0, saa - (sxa * sxa) / sxx)
    sse_pa = spa - (sxp * sxa) / sxx
    sse_u = max(0.0, sse_p - 2.0 * sse_pa + sse_a)
    rho_state = max(-0.999, min(1.5, 1.0 - (kappa_p + kappa_a)))
    noise_scale = max(sse_p + sse_a, sxx, 1e-30)
    if t > 3 and sse_u > 1e-16 * noise_scale:
        gamma_pu = max(-4.0, min(4.0, (sse_p - sse_pa) / sse_u))
        kappa_p_adj = kappa_p - gamma_pu * (1.0 + 3.0 * rho_state) / (t - 3.0)
    else:
        kappa_p_adj = kappa_p
    t_stat_p = kappa_p / math.sqrt(sse_p / ((t - 2) * sxx)) if (t > 2 and sse_p > 1e-18) else (float("inf") if kappa_p > 0 else 0.0)
    mu_a = yab - kappa_a * xb
    return {
        "kappaP": kappa_p,
        "kappaPAdj": kappa_p_adj,
        "tStatP": t_stat_p,
        "muA": mu_a,
        "halfLifeBars": math.log(2) / kappa_p_adj if kappa_p_adj > 0 else None,
    }


def black_scholes(entry_price: float, strike_price: float, time_to_expiry_sessions: float, iv: float, risk_free_rate: float, opt_type: str, tdpy: float) -> dict:
    t = time_to_expiry_sessions / tdpy
    d1 = (math.log(entry_price / strike_price) + (risk_free_rate + 0.5 * iv * iv) * t) / (iv * math.sqrt(t))
    d2 = d1 - iv * math.sqrt(t)
    if opt_type == "call":
        price = entry_price * normal_cdf(d1) - strike_price * math.exp(-risk_free_rate * t) * normal_cdf(d2)
        delta = normal_cdf(d1)
        theta = -(entry_price * normal_pdf(d1) * iv) / (2 * math.sqrt(t)) - risk_free_rate * strike_price * math.exp(-risk_free_rate * t) * normal_cdf(d2)
        rho_per_pct = strike_price * t * math.exp(-risk_free_rate * t) * normal_cdf(d2) / 100
    else:
        price = strike_price * math.exp(-risk_free_rate * t) * normal_cdf(-d2) - entry_price * normal_cdf(-d1)
        delta = normal_cdf(d1) - 1
        theta = -(entry_price * normal_pdf(d1) * iv) / (2 * math.sqrt(t)) + risk_free_rate * strike_price * math.exp(-risk_free_rate * t) * normal_cdf(-d2)
        rho_per_pct = -strike_price * t * math.exp(-risk_free_rate * t) * normal_cdf(-d2) / 100
    gamma = normal_pdf(d1) / (entry_price * iv * math.sqrt(t))
    vega_per_pct = entry_price * normal_pdf(d1) * math.sqrt(t) / 100
    return {
        "price": price,
        "optionDelta": delta,
        "optionGamma": gamma,
        "optionThetaPerSession": theta / tdpy,
        "optionThetaAnnual": theta,
        "optionVegaPerPct": vega_per_pct,
        "optionRhoPerPct": rho_per_pct,
    }


def bachelier(entry_price: float, strike_price: float, time_to_expiry_sessions: float, normal_vol: float, risk_free_rate: float, opt_type: str, tdpy: float) -> dict:
    t = time_to_expiry_sessions / tdpy
    sigma_t = normal_vol * math.sqrt(t)
    d = (entry_price - strike_price) / sigma_t
    undiscounted = (entry_price - strike_price) * normal_cdf(d) + sigma_t * normal_pdf(d)
    if opt_type == "put":
        undiscounted = (strike_price - entry_price) * normal_cdf(-d) + sigma_t * normal_pdf(d)
    price = math.exp(-risk_free_rate * t) * undiscounted
    discount = math.exp(-risk_free_rate * t)
    return {
        "price": price,
        "optionDelta": discount * (normal_cdf(d) if opt_type == "call" else normal_cdf(d) - 1),
        "optionGamma": discount * normal_pdf(d) / sigma_t,
        "optionNormalVegaPerUnit": discount * math.sqrt(t) * normal_pdf(d),
    }


def bachelier_carry(entry_price: float, strike_price: float, time_to_expiry_sessions: float, normal_vol: float, risk_free_rate: float, dividend_yield: float, opt_type: str, tdpy: float) -> dict:
    t = time_to_expiry_sessions / tdpy
    sigma_t = normal_vol * math.sqrt(t)
    carry = risk_free_rate - dividend_yield
    fwd = entry_price * math.exp(carry * t)
    disc = math.exp(-risk_free_rate * t)
    d = (fwd - strike_price) / sigma_t
    nd = normal_cdf(d)
    pdf = normal_pdf(d)
    raw = disc * ((strike_price - fwd) * normal_cdf(-d) + sigma_t * pdf) if opt_type == "put" else disc * ((fwd - strike_price) * nd + sigma_t * pdf)
    delta = math.exp(-dividend_yield * t) * (nd - 1 if opt_type == "put" else nd)
    gamma = math.exp((risk_free_rate - 2 * dividend_yield) * t) * pdf / sigma_t
    theta_ann = risk_free_rate * raw - carry * entry_price * delta - disc * normal_vol * pdf / (2 * math.sqrt(t))
    rho_pct = t * (entry_price * delta - raw) / 100
    vega_norm = disc * math.sqrt(t) * pdf
    return {
        "price": raw,
        "optionDelta": delta,
        "optionGamma": gamma,
        "optionThetaAnnual": theta_ann,
        "optionThetaPerSession": theta_ann / tdpy,
        "optionRhoPerPct": rho_pct,
        "optionNormalVegaPerUnit": vega_norm,
    }


def v3_inventory(mark_price: float, lower_price: float, upper_price: float, liquidity: float) -> dict:
    sqrt_p, sqrt_l, sqrt_u = math.sqrt(mark_price), math.sqrt(lower_price), math.sqrt(upper_price)
    if mark_price <= lower_price:
        token0, token1 = liquidity * (sqrt_u - sqrt_l) / (sqrt_l * sqrt_u), 0.0
    elif mark_price >= upper_price:
        token0, token1 = 0.0, liquidity * (sqrt_u - sqrt_l)
    else:
        token0, token1 = liquidity * (sqrt_u - sqrt_p) / (sqrt_p * sqrt_u), liquidity * (sqrt_p - sqrt_l)
    return {"token0": token0, "token1": token1, "value": token0 * mark_price + token1, "inventoryDeltaToken0": token0}


def impermanent_loss(mark_price: float, start_price: float) -> dict:
    ratio = mark_price / start_price
    return {"fullRangeV2IlProxy": 2 * math.sqrt(ratio) / (1 + ratio) - 1}


def capital_efficiency(range_width: float, skew: float) -> dict:
    return {"efficiency": 1 / (1 - ((1 - range_width) / (1 + skew * range_width)) ** 0.25)}


def funding_rate(perp_twap: float, spot_twap: float, hours: float) -> dict:
    basis = perp_twap / spot_twap - 1
    return {"basisFraction": basis, "cumulativeFundingProxy": basis * hours / 24}


def curvature_bleed(price: float, cost: float, ratio: float, annual_vol: float, bars_per_year: float) -> dict:
    curv = -math.sqrt(cost * ratio) / (2 * (ratio - 1) * (price ** 1.5))
    sigma_bar = annual_vol / math.sqrt(bars_per_year)
    bleed_per_bar = 0.5 * abs(curv) * price * price * sigma_bar * sigma_bar
    return {"bleedPerBar": bleed_per_bar, "bleedRatePerBar": bleed_per_bar / price}


def ar1_half_life(series: list[float]) -> float:
    num = sum(series[i] * series[i - 1] for i in range(1, len(series)))
    den = sum(series[i - 1] * series[i - 1] for i in range(1, len(series)))
    return math.log(2) / (-math.log(num / den))


def finite_quantile_horizon(entry: float, anchor: float, q: float, hl_bars: float, annual_vol: float, bars_per_year: float) -> dict:
    h_raw = hl_bars * math.log2(1.0 / (1.0 - q))
    h_bars = math.ceil(h_raw)
    period_vol = annual_vol * math.sqrt(h_bars / bars_per_year)
    x_t = (entry - anchor) / anchor
    return {"horizonRaw": h_raw, "horizonBars": h_bars, "targetPrice": entry + q * (anchor - entry), "zScore": x_t / period_vol}


def js_values(yz_rows: list[dict], mr_prices: list[float], mr_anchors: list[float]) -> dict:
    payload = json.dumps({"yzRows": yz_rows, "mrPrices": mr_prices, "mrAnchors": mr_anchors})
    code = f"""
      import {{
        bachelierCarryOption,
        bachelierOption,
        blackScholes,
        capitalEfficiency,
        computeExactConvexityBleed,
        decomposeAnchoredMeanReversion,
        deriveFiniteQuantileHorizon,
        estimateCumulativeFundingProxy,
        exactBregmanLoss,
        fullRangeV2ImpermanentLoss,
        getDeltaBandCurvatureBleed,
        getDeltaBands,
        invertDeltaBand,
        meanReversionHalfLife,
        solveOuBarrierPassage,
        uniswapV3Inventory,
      }} from './src/domain/formulas/core.js'
      import {{ computeYangZhangVolatility }} from './src/domain/market-data/yangZhangVolatility.js'
      import {{ resolveBarsPerYear }} from './src/domain/market-data/tdpy.js'
      const data = {payload}
      const bands = getDeltaBands({{ entryPrice: 100, formulaHorizonSessions: 30, iv: 0.4, deltaSlope: 0.3, tradingDaysPerYear: 365 }})
      const inv = invertDeltaBand({{ lowerPrice: bands.long.low, upperPrice: bands.long.high, entryPrice: 100, formulaHorizonSessions: 30, tradingDaysPerYear: 365 }})
      const highVolBands = getDeltaBands({{ entryPrice: 100, formulaHorizonSessions: 365, iv: 5.0, deltaSlope: 0.3, tradingDaysPerYear: 365 }})
      const highVolInv = invertDeltaBand({{ lowerPrice: highVolBands.long.low, upperPrice: highVolBands.long.high, entryPrice: 100, formulaHorizonSessions: 365, tradingDaysPerYear: 365 }})
      const padeLegacy = getDeltaBands({{ entryPrice: 100, formulaHorizonSessions: 30, iv: 0.4, deltaSlope: 0.3, tradingDaysPerYear: 365, mode: 'pade-legacy' }})
      const padeNull = getDeltaBands({{ entryPrice: 100, formulaHorizonSessions: 365, iv: 5.0, deltaSlope: 0.3, tradingDaysPerYear: 365, mode: 'pade-legacy' }})
      const bregman = exactBregmanLoss({{ price: 100, nextPrice: 82, C: bands.long.cost, r: bands.longRatio }})
      const exactBleedJump = computeExactConvexityBleed({{ price: 100, nextPrice: 82, sigmaDiffBar: 0.01, sigmaJumpBar: 0, feeRate: 0.005, C: bands.long.cost, r: bands.longRatio }})
      const yz = computeYangZhangVolatility(data.yzRows, {{ barsPerYear: 365 }})
      const yzDoji = computeYangZhangVolatility([{{ open: 100, high: 112, low: 88, close: 100 }}], {{ barsPerYear: 365 }})
      const orthoMr = decomposeAnchoredMeanReversion({{ priceSeries: data.mrPrices, anchorSeries: data.mrAnchors, minSamples: 10 }})
      const bearPrices = Array.from({{ length: 40 }}, (_, i) => 100 * Math.exp(-0.01 * i))
      const bearAnchors = Array.from({{ length: 40 }}, (_, i) => 106 * Math.exp(-0.01 * i))
      const orthoBear = decomposeAnchoredMeanReversion({{ priceSeries: bearPrices, anchorSeries: bearAnchors }})
      const ouBuy = solveOuBarrierPassage({{ spotPrice: 100, anchorPrice: 105, stopPrice: 90, targetPrice: 110, side: 'buy', kappaP: 0.08, muA: 0, sigmaAnnual: 0.4, barsPerYear: 365, gridSize: 180 }})
      const ouSell = solveOuBarrierPassage({{ spotPrice: 100, anchorPrice: 95, stopPrice: 110, targetPrice: 90, side: 'sell', kappaP: 0.08, muA: 0, sigmaAnnual: 0.4, barsPerYear: 365, gridSize: 180 }})
      const ouInteriorBuy = solveOuBarrierPassage({{ spotPrice: 100, anchorPrice: 108, stopPrice: 92, targetPrice: 112, side: 'buy', kappaP: 0.15, muA: 0.001, sigmaAnnual: 0.25, barsPerYear: 35040, gridSize: 160 }})
      const ouInteriorSell = solveOuBarrierPassage({{ spotPrice: 100, anchorPrice: 92, stopPrice: 108, targetPrice: 88, side: 'sell', kappaP: 0.15, muA: -0.001, sigmaAnnual: 0.25, barsPerYear: 35040, gridSize: 160 }})
      const ouExtremeTrap = solveOuBarrierPassage({{ spotPrice: 100, anchorPrice: 105, stopPrice: 90, targetPrice: 110, side: 'buy', kappaP: 0.2, muA: -0.005, sigmaAnnual: 0.02, barsPerYear: 105120 }})
      const ouLogMartingale = solveOuBarrierPassage({{ spotPrice: 100, anchorPrice: 100, stopPrice: 80, targetPrice: 120, side: 'buy', kappaP: 0, muA: 0, sigmaAnnual: 0.5, barsPerYear: 365, gridSize: 300 }})
      const ouPriceMartingale = solveOuBarrierPassage({{ spotPrice: 100, anchorPrice: 100, stopPrice: 80, targetPrice: 120, side: 'buy', kappaP: 0, muA: -(0.5 * 0.5) / (2 * 365), sigmaAnnual: 0.5, barsPerYear: 365, gridSize: 300 }})
      const bs = blackScholes({{ entryPrice: 100, strikePrice: 105, timeToExpirySessions: 30, iv: 0.4, riskFreeRate: 0.04, type: 'put', tradingDaysPerYear: 365 }})
      const bach = bachelierOption({{ entryPrice: 100, strikePrice: 105, timeToExpirySessions: 30, normalVol: 40, riskFreeRate: 0.04, type: 'put', tradingDaysPerYear: 365 }})
      const bachCarry = bachelierCarryOption({{ entryPrice: 100, strikePrice: 105, timeToExpirySessions: 30, normalVol: 40, riskFreeRate: 0.04, dividendYield: 0.01, type: 'put', tradingDaysPerYear: 365 }})
      const lp = uniswapV3Inventory({{ markPrice: 110, lowerPrice: 70, upperPrice: 130, liquidity: 10 }})
      const il = fullRangeV2ImpermanentLoss({{ markPrice: 110, startPrice: 100, liquidity: 10 }})
      const ce = capitalEfficiency({{ rangeWidth: 0.1, skew: 1.4 }})
      const funding = estimateCumulativeFundingProxy({{ perpTwap: 101, spotTwap: 100, horizonHours: 8 }})
      const bleed = getDeltaBandCurvatureBleed({{ price: 100, cost: bands.long.cost, ratio: bands.longRatio, annualVol: 0.4, barsPerYear: 35040 }})
      const crypto15mScale = resolveBarsPerYear({{ sample: {{ market: '加密', symbol: 'BTCUSDT' }}, interval: '15m' }})
      const us1hScale = resolveBarsPerYear({{ sample: {{ market: '美股', symbol: 'NVDA' }}, interval: '1h' }})
      const bands15m = getDeltaBands({{ entryPrice: 60000, horizonBars: 16, iv: 0.65, deltaSlope: 0.25, barsPerYear: crypto15mScale.barsPerYear }})
      const bandsUs1h = getDeltaBands({{ entryPrice: 120, horizonBars: 10, iv: 0.45, deltaSlope: 0.3, barsPerYear: us1hScale.barsPerYear }})
      const mr = meanReversionHalfLife({{ costDistanceSeries: [-0.1, -0.08, -0.064, -0.0512, -0.04096, -0.032768] }})
      const qh = deriveFiniteQuantileHorizon({{ entryPrice: 90, anchorPrice: 100, recoveryFraction: 0.68, halfLifeBars: mr.halfLifeBars, annualVol: 0.6, barsPerYear: 35040 }})
      const qRejected = deriveFiniteQuantileHorizon({{ entryPrice: 90, anchorPrice: 100, recoveryFraction: 1, halfLifeBars: mr.halfLifeBars }})
      console.log(JSON.stringify({{ bands, inv, highVolBands, highVolInv, padeLegacy, padeNull, bregman, exactBleedJump, yz, yzDoji, orthoMr, orthoBear, ouBuy, ouSell, ouInteriorBuy, ouInteriorSell, ouExtremeTrap, ouPriceMartingale, ouLogMartingale, bs, bach, bachCarry, lp, il, ce, funding, bleed, crypto15mScale, us1hScale, bands15m, bandsUs1h, mr, qh, qRejected }}))
    """
    result = subprocess.run(["node", "--input-type=module", "-e", code], cwd=ROOT, check=True, capture_output=True, text=True)
    return json.loads(result.stdout)


def compare(label: str, js: float, py: float, tol: float = TOL) -> list[str]:
    if js is None or not math.isfinite(js) or not math.isfinite(py):
        return [f"{label}: non-finite JS={js} PY={py}"]
    err = abs(js - py)
    scale = max(1.0, abs(js), abs(py))
    if err / scale > tol:
        return [f"{label}: JS={js:.12g} PY={py:.12g} err={err:.3g}"]
    return []


def main() -> int:
    yz_rows = [
        {"open": 100 + 0.5 * i, "high": 103 + 0.6 * i, "low": 98 + 0.4 * i, "close": 101 + 0.5 * i}
        for i in range(15)
    ]
    mr_anchors = [100.0] * 30
    mr_prices = [100.0]
    for i in range(1, 30):
        mr_prices.append(100.0 * math.exp(0.75 * math.log(mr_prices[-1] / 100.0) + 0.02 * math.sin(i)))

    js = js_values(yz_rows, mr_prices, mr_anchors)
    py_bands = get_delta_bands(100, 30, 0.4, 0.3, 365)
    py_high_vol = get_delta_bands(100, 365, 5.0, 0.3, 365)
    py_pade = get_pade_delta_bands(100, 30, 0.4, 0.3, 365)
    py_mr_series = [-0.1, -0.08, -0.064, -0.0512, -0.04096, -0.032768]
    py_hl = ar1_half_life(py_mr_series)
    py = {
        "bands": py_bands,
        "inv": invert_delta_band(py_bands["longLow"], py_bands["longHigh"], 100, 30, 365),
        "highVol": py_high_vol,
        "highVolInv": invert_delta_band(py_high_vol["longLow"], py_high_vol["longHigh"], 100, 365, 365),
        "pade": py_pade,
        "bregman": exact_bregman_loss(100, 82, py_bands["longCost"], py_bands["ratio"]),
        "yz": compute_yang_zhang_volatility(yz_rows, 365),
        "orthoMr": decompose_anchored_mr(mr_prices, mr_anchors),
        "ouPriceMartingaleU": (100 - 80) / (120 - 80),
        "ouLogMartingaleU": math.log(100 / 80) / math.log(120 / 80),
        "bs": black_scholes(100, 105, 30, 0.4, 0.04, "put", 365),
        "bach": bachelier(100, 105, 30, 40, 0.04, "put", 365),
        "bachCarry": bachelier_carry(100, 105, 30, 40, 0.04, 0.01, "put", 365),
        "lp": v3_inventory(110, 70, 130, 10),
        "il": impermanent_loss(110, 100),
        "ce": capital_efficiency(0.1, 1.4),
        "funding": funding_rate(101, 100, 8),
        "bleed": curvature_bleed(100, py_bands["longCost"], py_bands["ratio"], 0.4, 35040),
        "bands15m": get_delta_bands(60000, 16, 0.65, 0.25, 35040),
        "bandsUs1h": get_delta_bands(120, 10, 0.45, 0.3, 1638),
        "hl": py_hl,
        "qh": finite_quantile_horizon(90, 100, 0.68, py_hl, 0.6, 35040),
    }
    checks = [
        ("delta-band.long.low", js["bands"]["long"]["low"], py["bands"]["longLow"]),
        ("delta-band.long.cost", js["bands"]["long"]["cost"], py["bands"]["longCost"]),
        ("delta-band.long.high", js["bands"]["long"]["high"], py["bands"]["longHigh"]),
        ("delta-band.long.curvatureAtEntry", js["bands"]["long"]["curvatureAtEntry"], py["bands"]["longCurvature"]),
        ("invert-delta.impliedVol", js["inv"]["impliedVol"], py["inv"]["impliedVol"]),
        ("invert-delta.impliedDeltaSlope", js["inv"]["impliedDeltaSlope"], py["inv"]["impliedDeltaSlope"]),
        ("invert-delta.impliedAnchor", js["inv"]["impliedAnchor"], py["inv"]["impliedAnchor"]),
        ("high-vol.omega>1.long.low", js["highVolBands"]["long"]["low"], py["highVol"]["longLow"]),
        ("high-vol.omega>1.long.high", js["highVolBands"]["long"]["high"], py["highVol"]["longHigh"]),
        ("high-vol.omega>1.invert.iv", js["highVolInv"]["impliedVol"], 5.0),
        ("pade-legacy.long.low", js["padeLegacy"]["long"]["low"], py["pade"]["longLow"]),
        ("pade-legacy.long.high", js["padeLegacy"]["long"]["high"], py["pade"]["longHigh"]),
        ("bregman.loss(100->82)", js["bregman"], py["bregman"]),
        ("yang-zhang.annualVol", js["yz"]["annualVol"], py["yz"]["annualVol"]),
        ("yang-zhang.k", js["yz"]["k"], py["yz"]["k"]),
        ("ortho-mr.kappaP", js["orthoMr"]["kappaP"], py["orthoMr"]["kappaP"]),
        ("ortho-mr.kappaPAdj", js["orthoMr"]["kappaPAdj"], py["orthoMr"]["kappaPAdj"]),
        ("ortho-mr.tStatP", js["orthoMr"]["tStatP"], py["orthoMr"]["tStatP"]),
        ("ou-price-martingale.uTargetProb", js["ouPriceMartingale"]["uTargetProb"], py["ouPriceMartingaleU"]),
        ("ou-log-martingale.uTargetProb", js["ouLogMartingale"]["uTargetProb"], py["ouLogMartingaleU"]),
        ("ou-buy.conservation", js["ouBuy"]["uTargetProb"] + js["ouBuy"]["stopProb"], 1.0),
        ("ou-sell.conservation", js["ouSell"]["uTargetProb"] + js["ouSell"]["stopProb"], 1.0),
        ("black-scholes.price", js["bs"]["price"], py["bs"]["price"]),
        ("black-scholes.optionDelta", js["bs"]["optionDelta"], py["bs"]["optionDelta"]),
        ("black-scholes.optionGamma", js["bs"]["optionGamma"], py["bs"]["optionGamma"]),
        ("black-scholes.optionThetaPerSession", js["bs"]["optionThetaPerSession"], py["bs"]["optionThetaPerSession"]),
        ("black-scholes.optionThetaAnnual", js["bs"]["optionThetaAnnual"], py["bs"]["optionThetaAnnual"]),
        ("black-scholes.optionVegaPerPct", js["bs"]["optionVegaPerPct"], py["bs"]["optionVegaPerPct"]),
        ("black-scholes.optionRhoPerPct", js["bs"]["optionRhoPerPct"], py["bs"]["optionRhoPerPct"]),
        ("bachelier.price", js["bach"]["price"], py["bach"]["price"]),
        ("bachelier.optionDelta", js["bach"]["optionDelta"], py["bach"]["optionDelta"]),
        ("bachelier.optionGamma", js["bach"]["optionGamma"], py["bach"]["optionGamma"]),
        ("bachelier.optionNormalVegaPerUnit", js["bach"]["optionNormalVegaPerUnit"], py["bach"]["optionNormalVegaPerUnit"]),
        ("bachelier-carry.price", js["bachCarry"]["price"], py["bachCarry"]["price"]),
        ("bachelier-carry.optionDelta", js["bachCarry"]["optionDelta"], py["bachCarry"]["optionDelta"]),
        ("bachelier-carry.optionGamma", js["bachCarry"]["optionGamma"], py["bachCarry"]["optionGamma"]),
        ("bachelier-carry.optionThetaAnnual", js["bachCarry"]["optionThetaAnnual"], py["bachCarry"]["optionThetaAnnual"]),
        ("bachelier-carry.optionThetaPerSession", js["bachCarry"]["optionThetaPerSession"], py["bachCarry"]["optionThetaPerSession"]),
        ("bachelier-carry.optionRhoPerPct", js["bachCarry"]["optionRhoPerPct"], py["bachCarry"]["optionRhoPerPct"]),
        ("bachelier-carry.optionNormalVegaPerUnit", js["bachCarry"]["optionNormalVegaPerUnit"], py["bachCarry"]["optionNormalVegaPerUnit"]),
        ("lp-v3.token0", js["lp"]["token0"], py["lp"]["token0"]),
        ("lp-v3.token1", js["lp"]["token1"], py["lp"]["token1"]),
        ("lp-v3.value", js["lp"]["value"], py["lp"]["value"]),
        ("lp-v3.inventoryDeltaToken0", js["lp"]["inventoryDeltaToken0"], py["lp"]["inventoryDeltaToken0"]),
        ("full-range-v2-il", js["il"]["fullRangeV2IlProxy"], py["il"]["fullRangeV2IlProxy"]),
        ("capital-efficiency", js["ce"]["efficiency"], py["ce"]["efficiency"]),
        ("funding.basisFraction", js["funding"]["basisFraction"], py["funding"]["basisFraction"]),
        ("funding.cumulativeFundingProxy", js["funding"]["cumulativeFundingProxy"], py["funding"]["cumulativeFundingProxy"]),
        ("curvature-bleed.bleedPerBar", js["bleed"]["bleedPerBar"], py["bleed"]["bleedPerBar"]),
        ("curvature-bleed.bleedRatePerBar", js["bleed"]["bleedRatePerBar"], py["bleed"]["bleedRatePerBar"]),
        ("tdpy.crypto15m.barsPerYear", js["crypto15mScale"]["barsPerYear"], 35040),
        ("tdpy.us1h.barsPerYear", js["us1hScale"]["barsPerYear"], 1638),
        ("intraday-15m.delta-band.long.low", js["bands15m"]["long"]["low"], py["bands15m"]["longLow"]),
        ("intraday-15m.delta-band.long.high", js["bands15m"]["long"]["high"], py["bands15m"]["longHigh"]),
        ("intraday-us1h.delta-band.long.low", js["bandsUs1h"]["long"]["low"], py["bandsUs1h"]["longLow"]),
        ("intraday-us1h.delta-band.long.high", js["bandsUs1h"]["long"]["high"], py["bandsUs1h"]["longHigh"]),
        ("ar1.arCoefficient", js["mr"]["arCoefficient"], 0.8),
        ("ar1.halfLifeBars", js["mr"]["halfLifeBars"], py["hl"]),
        ("finite-quantile.horizonRaw", js["qh"]["horizonRaw"], py["qh"]["horizonRaw"]),
        ("finite-quantile.horizonBars", js["qh"]["horizonBars"], py["qh"]["horizonBars"]),
        ("finite-quantile.targetPrice", js["qh"]["targetPrice"], py["qh"]["targetPrice"]),
        ("finite-quantile.zScore", js["qh"]["zScore"], py["qh"]["zScore"]),
    ]
    failures = [msg for label, j, p in checks for msg in compare(label, j, p)]
    if js["padeNull"] is not None:
        failures.append(f"pade-legacy.omega>1: expected null, got {js['padeNull']}")
    if not (js["exactBleedJump"]["jumpTriggered"] and js["exactBleedJump"]["jumpBleed"] > 0):
        failures.append(f"exact-bleed-jump: expected jumpTriggered & jumpBleed > 0, got {js['exactBleedJump']}")
    if not (js["yzDoji"]["sigmaBar"] > 0 and js["yzDoji"]["k"] == 0):
        failures.append(f"yang-zhang.doji: expected sigmaBar > 0 and k = 0, got {js['yzDoji']}")
    if js["orthoBear"]["valid"] is not False or not js["orthoBear"]["anchorCollapseDetected"]:
        failures.append(f"ortho-bear: expected anchor-collapse rejection, got {js['orthoBear']}")
    if not (js["ouBuy"]["expectedBars"] >= 0 and js["ouSell"]["expectedBars"] >= 0 and js["ouBuy"]["residualMax"] < 1e-10 and js["ouSell"]["residualMax"] < 1e-10):
        failures.append(f"ou-barrier: invalid expectedBars or residualMax: buy={js['ouBuy']} sell={js['ouSell']}")
    for tag in ("ouInteriorBuy", "ouInteriorSell"):
        ou_int = js[tag]
        if not (
            ou_int.get("valid") is True
            and abs(ou_int["uTargetProb"] - 1.0) < 1e-10
            and abs(ou_int["uTargetProb"] + ou_int["stopProb"] - 1.0) < 1e-12
            and ou_int["expectedBars"] > 0
            and ou_int["residualU"] < 1e-10
            and ou_int["relativeResidualM"] < 1e-10
        ):
            failures.append(f"ou-barrier.{tag}: interior high-Peclet check failed: {ou_int}")
    if js["ouExtremeTrap"].get("valid") is not False:
        failures.append(f"ou-barrier.extreme-trap: expected valid=False under IEEE-754 underflow, got {js['ouExtremeTrap']}")
    if js["qRejected"].get("eligible") is not False or js["qRejected"].get("status") != "model-gate-failed":
        failures.append(f"finite-quantile.q=1: expected model-gate-failed, got {js['qRejected']}")
    for field in ["optionThetaPerSession", "optionThetaAnnual", "optionVegaPerPct", "optionRhoPerPct"]:
        if js["bach"].get(field) is not None:
            failures.append(f"bachelier.{field}: expected null, got {js['bach'].get(field)}")
    if failures:
        print("formula audit failed", file=sys.stderr)
        for failure in failures:
            print(failure, file=sys.stderr)
        return 1
    print(f"formula audit passed: {len(checks)} tolerance checks")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
