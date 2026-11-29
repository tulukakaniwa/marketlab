# Formula and Risk Contract

Read before interpreting CK/LP, AMM, option Greeks, volatility, carry, or portfolio fields.

## Formula Layer Semantics

| Layer                                         | Input Mode                     | Interpretation & Boundaries                                                                                        |
| --------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| OHLCV, cost anchor/band, ATR, realized vol    | observed local history         | Causal prefix market-path diagnostics                                                                              |
| Normal deviation (`z`, tail) / empirical rank | sample diagnostic              | Standardized extremeness under normal/sample ref — **not** reversion probability                                   |
| AR(1) `arCoefficient` / `halfLifeSessions`    | AR(1)-through-origin fit       | Only `0 < arCoefficient < 1` (`monotonic-decay`) passes; conditional `expectedSessions` assumes zero future shocks |
| `GetDelta` bands & curvature                  | scenario coordinate            | Dimensionless wave $\tau = H / (N \cdot 2\pi)$, $V''(P) < 0$ negative convexity                                    |
| BSM / Asian / Bachelier & Greeks              | `historical-realized-scenario` | `isMarketIv=false`; requires explicit `--option-tenor-sessions` (else `null` + `missingInputs`)                    |
| `syntheticCkGeometry`                         | `unit-liquidity` (`L=1`) proxy | Symmetric ATR band shape normalized at anchor — **not** real LP position, fee yield, or return                     |
| `capitalEfficiency` / `fullRangeV2IlProxy`    | exact geometry / v2 proxy      | Valued on separate bases (`range-geometric-midpoint` vs `arithmetic-center` vs v2 spot/anchor); never add CE + IL  |
| `funding` / `netCarry` (A/H stocks)           | missing input                  | Keep `null`; A/H stocks lack perpetual funding data                                                                |
| `dynamicHolding` / `orderPlan`                | domain query                   | Research/simulation gate; still requires account equity & live execution inputs                                    |

## CK Capital-Efficiency & Skew Frontiers

- Symmetric frontier (`Pa = P0(1-x)`, `Pb = P0(1+x)`): `CE(x) = 1 / (1 - ((1-x)/(1+x))^(1/4))`, inflection `256x^4 - 160x^2 - 15 = 0` gives `x* ≈ 0.8413`, `CE(x*) ≈ 2.1826` at geometric midpoint `sqrt(Pa*Pb)` (distinct from current-price `CE(P0) = 2 / (2 - sqrt(P0/Pb) - sqrt(Pa/P0)) ≈ 2.3130`).
- Directional skew frontier (`Pa = P0(1-x)`, `Pb = P0(1+alpha*x)`, `u = ((1-x)/(1+alpha*x))^(1/4)`): `3*alpha*u^5 - 5*alpha*u^4 - 5*u + 3 = 0`. At `alpha=0`, `x = 0.8704` (distinct from the conditional 3-half-life coordinate `q = 1 - 2^(-3) = 0.875`).

## Unit & Valuation Ledger

- **Options**: `timeToExpirySessions` is contract tenor, never `formulaHorizonSessions` or `halfLifeSessions`. Blank premium stays `null`; Gamma PnL uses unit-size one-ATR shock, not RMB PnL.
- **LP Fees**: Fee tier is a rate, not revenue; `estimateLpPathFees()` requires volume path, liquidity share, and in-range fraction (`inRangeFraction=1` fallback remains a `path-scenario`).
- **Portfolio Ledger**: `PnL = current mark value - entry cashflow + realized cashflows - costs`. Never sum unaligned legs; keep `scenarioTotal` separate while `totalPnl = null` whenever premiums, path fees, funding settlement, or LP ranges are missing.
- **Promotion Gate**: Switching `research-only` / `calibration-required` to executable requires complete timestamped quotes/identity, aligned units/notional/horizon, account equity/risk budget, bid/ask/depth/slippage, settlement rules, stress tests, and out-of-sample validation.
