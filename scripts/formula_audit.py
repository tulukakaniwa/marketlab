#!/usr/bin/env python3
"""Independent Python formula checks against the JS domain implementation."""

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


def get_delta_bands(entry_price: float, formula_horizon_sessions: float, iv: float, delta_slope: float, tdpy: float) -> dict:
    e_t = math.sqrt(formula_horizon_sessions / (tdpy * 2 * math.pi))
    wave = iv * e_t
    ratio = ((1 + wave) / (1 - wave)) ** 2
    long_cost = entry_price * (delta_slope * ratio - delta_slope + 1) ** 2 / ratio
    short_cost = entry_price * (delta_slope / ratio - delta_slope + 1) ** 2 * ratio
    long_curv = -math.sqrt(long_cost * ratio) / (2 * (ratio - 1) * (entry_price ** 1.5))
    return {
        "wave": wave,
        "ratio": ratio,
        "longLow": long_cost / ratio,
        "longCost": long_cost,
        "longHigh": long_cost * ratio,
        "longCurvature": long_curv,
        "shortLow": short_cost / ratio,
        "shortCost": short_cost,
        "shortHigh": short_cost * ratio,
    }


def invert_delta_band(lower_price: float, upper_price: float, entry_price: float, formula_horizon_sessions: float, tdpy: float) -> dict:
    ratio = math.sqrt(upper_price / lower_price)
    rho = math.sqrt(ratio)
    wave = (rho - 1) / (rho + 1)
    time_scale = math.sqrt(formula_horizon_sessions / (tdpy * 2 * math.pi))
    implied_vol = wave / time_scale
    implied_slope = (math.sqrt(upper_price / entry_price) - 1) / (ratio - 1)
    return {"impliedVol": implied_vol, "impliedDeltaSlope": implied_slope, "impliedAnchor": math.sqrt(lower_price * upper_price)}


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
        "optionThetaPerSession": None,
        "optionThetaAnnual": None,
        "optionVegaPerPct": None,
        "optionRhoPerPct": None,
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
    sqrt_p = math.sqrt(mark_price)
    sqrt_l = math.sqrt(lower_price)
    sqrt_u = math.sqrt(upper_price)
    if mark_price <= lower_price:
        token0 = liquidity * (sqrt_u - sqrt_l) / (sqrt_l * sqrt_u)
        token1 = 0
    elif mark_price >= upper_price:
        token0 = 0
        token1 = liquidity * (sqrt_u - sqrt_l)
    else:
        token0 = liquidity * (sqrt_u - sqrt_p) / (sqrt_p * sqrt_u)
        token1 = liquidity * (sqrt_p - sqrt_l)
    return {"token0": token0, "token1": token1, "value": token0 * mark_price + token1, "inventoryDeltaToken0": token0}


def impermanent_loss(mark_price: float, start_price: float) -> dict:
    ratio = mark_price / start_price
    il = 2 * math.sqrt(ratio) / (1 + ratio) - 1
    return {"fullRangeV2IlProxy": il}


def capital_efficiency(range_width: float, skew: float) -> dict:
    lower = 1 - range_width
    upper = 1 + skew * range_width
    return {"efficiency": 1 / (1 - (lower / upper) ** 0.25)}


def funding_rate(perp_twap: float, spot_twap: float, hours: float) -> dict:
    basis = perp_twap / spot_twap - 1
    cumulative = basis * hours / 24
    return {"basisFraction": basis, "cumulativeFundingProxy": cumulative}


def curvature_bleed(price: float, cost: float, ratio: float, annual_vol: float, bars_per_year: float) -> dict:
    curv = -math.sqrt(cost * ratio) / (2 * (ratio - 1) * (price ** 1.5))
    sigma_bar = annual_vol / math.sqrt(bars_per_year)
    bleed_per_bar = 0.5 * abs(curv) * price * price * sigma_bar * sigma_bar
    return {"bleedPerBar": bleed_per_bar, "bleedRatePerBar": bleed_per_bar / price}


def ar1_half_life(series: list[float]) -> float:
    num = sum(series[i] * series[i - 1] for i in range(1, len(series)))
    den = sum(series[i - 1] * series[i - 1] for i in range(1, len(series)))
    rho = num / den
    return math.log(2) / (-math.log(rho))


def finite_quantile_horizon(entry: float, anchor: float, q: float, hl_bars: float, annual_vol: float, bars_per_year: float) -> dict:
    h_raw = hl_bars * math.log2(1.0 / (1.0 - q))
    h_bars = math.ceil(h_raw)
    period_vol = annual_vol * math.sqrt(h_bars / bars_per_year)
    x_t = (entry - anchor) / anchor
    return {"horizonRaw": h_raw, "horizonBars": h_bars, "targetPrice": entry + q * (anchor - entry), "zScore": x_t / period_vol}


def js_values() -> dict:
    code = """
      import {
        bachelierCarryOption,
        bachelierOption,
        blackScholes,
        capitalEfficiency,
        deriveFiniteQuantileHorizon,
        estimateCumulativeFundingProxy,
        getDeltaBandCurvatureBleed,
        getDeltaBands,
        fullRangeV2ImpermanentLoss,
        invertDeltaBand,
        meanReversionHalfLife,
        uniswapV3Inventory,
      } from './src/domain/formulas/core.js'
      import { resolveBarsPerYear } from './src/domain/market-data/tdpy.js'
      const bands = getDeltaBands({ entryPrice: 100, formulaHorizonSessions: 30, iv: 0.4, deltaSlope: 0.3, tradingDaysPerYear: 365 })
      const inv = invertDeltaBand({ lowerPrice: bands.long.low, upperPrice: bands.long.high, entryPrice: 100, formulaHorizonSessions: 30, tradingDaysPerYear: 365 })
      const bs = blackScholes({ entryPrice: 100, strikePrice: 105, timeToExpirySessions: 30, iv: 0.4, riskFreeRate: 0.04, type: 'put', tradingDaysPerYear: 365 })
      const bach = bachelierOption({ entryPrice: 100, strikePrice: 105, timeToExpirySessions: 30, normalVol: 40, riskFreeRate: 0.04, type: 'put', tradingDaysPerYear: 365 })
      const bachCarry = bachelierCarryOption({ entryPrice: 100, strikePrice: 105, timeToExpirySessions: 30, normalVol: 40, riskFreeRate: 0.04, dividendYield: 0.01, type: 'put', tradingDaysPerYear: 365 })
      const lp = uniswapV3Inventory({ markPrice: 110, lowerPrice: 70, upperPrice: 130, liquidity: 10 })
      const il = fullRangeV2ImpermanentLoss({ markPrice: 110, startPrice: 100, liquidity: 10 })
      const ce = capitalEfficiency({ rangeWidth: 0.1, skew: 1.4 })
      const funding = estimateCumulativeFundingProxy({ perpTwap: 101, spotTwap: 100, horizonHours: 8 })
      const bleed = getDeltaBandCurvatureBleed({ price: 100, cost: bands.long.cost, ratio: bands.longRatio, annualVol: 0.4, barsPerYear: 35040 })
      const crypto15mScale = resolveBarsPerYear({ sample: { market: '加密', symbol: 'BTCUSDT' }, interval: '15m' })
      const us1hScale = resolveBarsPerYear({ sample: { market: '美股', symbol: 'NVDA' }, interval: '1h' })
      const bands15m = getDeltaBands({ entryPrice: 60000, horizonBars: 16, iv: 0.65, deltaSlope: 0.25, barsPerYear: crypto15mScale.barsPerYear })
      const bandsUs1h = getDeltaBands({ entryPrice: 120, horizonBars: 10, iv: 0.45, deltaSlope: 0.3, barsPerYear: us1hScale.barsPerYear })
      const mr = meanReversionHalfLife({ costDistanceSeries: [-0.1, -0.08, -0.064, -0.0512, -0.04096, -0.032768] })
      const qh = deriveFiniteQuantileHorizon({ entryPrice: 90, anchorPrice: 100, recoveryFraction: 0.68, halfLifeBars: mr.halfLifeBars, annualVol: 0.6, barsPerYear: 35040 })
      const qRejected = deriveFiniteQuantileHorizon({ entryPrice: 90, anchorPrice: 100, recoveryFraction: 1, halfLifeBars: mr.halfLifeBars })
      console.log(JSON.stringify({ bands, inv, bs, bach, bachCarry, lp, il, ce, funding, bleed, crypto15mScale, us1hScale, bands15m, bandsUs1h, mr, qh, qRejected }))
    """
    result = subprocess.run(
        ["node", "--input-type=module", "-e", code],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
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
    js = js_values()
    py_bands = get_delta_bands(100, 30, 0.4, 0.3, 365)
    py_mr_series = [-0.1, -0.08, -0.064, -0.0512, -0.04096, -0.032768]
    py_hl = ar1_half_life(py_mr_series)
    py = {
        "bands": py_bands,
        "inv": invert_delta_band(py_bands["longLow"], py_bands["longHigh"], 100, 30, 365),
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
        ("black-scholes.price", js["bs"]["price"], py["bs"]["price"]),
        ("black-scholes.optionDelta", js["bs"]["optionDelta"], py["bs"]["optionDelta"]),
        ("black-scholes.optionGamma", js["bs"]["optionGamma"], py["bs"]["optionGamma"]),
        (
            "black-scholes.optionThetaPerSession",
            js["bs"]["optionThetaPerSession"],
            py["bs"]["optionThetaPerSession"],
        ),
        ("black-scholes.optionThetaAnnual", js["bs"]["optionThetaAnnual"], py["bs"]["optionThetaAnnual"]),
        ("black-scholes.optionVegaPerPct", js["bs"]["optionVegaPerPct"], py["bs"]["optionVegaPerPct"]),
        ("black-scholes.optionRhoPerPct", js["bs"]["optionRhoPerPct"], py["bs"]["optionRhoPerPct"]),
        ("bachelier.price", js["bach"]["price"], py["bach"]["price"]),
        ("bachelier.optionDelta", js["bach"]["optionDelta"], py["bach"]["optionDelta"]),
        ("bachelier.optionGamma", js["bach"]["optionGamma"], py["bach"]["optionGamma"]),
        (
            "bachelier.optionNormalVegaPerUnit",
            js["bach"]["optionNormalVegaPerUnit"],
            py["bach"]["optionNormalVegaPerUnit"],
        ),
        ("bachelier-carry.price", js["bachCarry"]["price"], py["bachCarry"]["price"]),
        ("bachelier-carry.optionDelta", js["bachCarry"]["optionDelta"], py["bachCarry"]["optionDelta"]),
        ("bachelier-carry.optionGamma", js["bachCarry"]["optionGamma"], py["bachCarry"]["optionGamma"]),
        ("bachelier-carry.optionThetaAnnual", js["bachCarry"]["optionThetaAnnual"], py["bachCarry"]["optionThetaAnnual"]),
        (
            "bachelier-carry.optionThetaPerSession",
            js["bachCarry"]["optionThetaPerSession"],
            py["bachCarry"]["optionThetaPerSession"],
        ),
        ("bachelier-carry.optionRhoPerPct", js["bachCarry"]["optionRhoPerPct"], py["bachCarry"]["optionRhoPerPct"]),
        (
            "bachelier-carry.optionNormalVegaPerUnit",
            js["bachCarry"]["optionNormalVegaPerUnit"],
            py["bachCarry"]["optionNormalVegaPerUnit"],
        ),
        ("lp-v3.token0", js["lp"]["token0"], py["lp"]["token0"]),
        ("lp-v3.token1", js["lp"]["token1"], py["lp"]["token1"]),
        ("lp-v3.value", js["lp"]["value"], py["lp"]["value"]),
        (
            "lp-v3.inventoryDeltaToken0",
            js["lp"]["inventoryDeltaToken0"],
            py["lp"]["inventoryDeltaToken0"],
        ),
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
