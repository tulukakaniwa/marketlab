# Formula Wiring Audit

目的：逐项检查公式不是“目录项”或“空实现”。每个公式阶段必须至少满足一条真实接线：

- domain 函数可用固定样本算出有限值或非空曲线。
- 如果进入 K 线图，必须通过 `FORMULA_PATH_CURVES` 声明 source、unit、pane、status，并由 `formulaPath` 输出非空数据。
- 如果只属于研究层，必须有 `research-only` / `proxy-only` / `protocol-unverified` 状态和边界说明。
- 模拟计划层只能消费成本带、GetDelta 带、账户和情景预算；输出必须标为 `simulation-only`。

## Automated Checks

`pnpm run audit:formulas` 串行执行三个纯数值与接线审计脚本（仅依赖 Python 3 标准库与 Node）：

1. `formula_audit.py`：Python 独立重算 GetDelta（含日内 `barsPerYear` 与负凸性流血率）、`invertDeltaBand`、AR(1) 与有限分位周期、BS、Bachelier、Spot-Carry Bachelier、LP v3、IL、CE、funding proxy，并按 `1e-5` 容差对比 JS 输出。
2. `chart_formula_audit.py`：检查 chart 字段 metadata 来自 `FORMULA_PATH_FIELDS` 与 `registry.js`，每条可画曲线输出非空有限值并被图表目录消费。
3. `formula_wiring_audit.py`：逐个对 `registry.js` 中 24 个阶段运行真实 domain 计算（BTC/NVDA/TSLA 与全量本地数据集不变量校验），禁止空实现。

## Stage Matrix

| Stage                   | Domain wiring                                                                                                            | Chart wiring                                          | Status gate                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- | ---------------------------------- |
| `path`                  | `buildMarketStatePath()` length + mark/vol finite                                                                        | K line input                                          | implemented                        |
| `cost`                  | `buildCostPath()` anchor/upper/lower finite                                                                              | `costAnchor/costUpper/costLower`                      | implemented                        |
| `volatility`            | `buildMarketState()` annualVol/ATR finite                                                                                | IV input and status                                   | implemented                        |
| `delta-band`            | `getDeltaBands()` low/cost/high finite                                                                                   | `deltaUpper/deltaLower`                               | implemented                        |
| `option-greeks`         | `blackScholes()` price/Delta/Gamma finite; missing Greek stays null                                                      | `optionDelta/optionGamma/optionThetaPerSession`       | research-only                      |
| `asian-option`          | `asianOption()` + `bachelierOption()` finite                                                                             | formula drawer/research chart                         | research-only                      |
| `lp-inventory`          | `uniswapV3Inventory()` token/value finite                                                                                | `lpValue/lpNormalizedDelta/lpLowerPrice/lpUpperPrice` | research-only                      |
| `liquidity-fingerprint` | `liquidityFingerprint()` base/active/cost/order/range component density, segment weights, stats non-empty                | research chart                                        | research-only                      |
| `amm-geometry`          | `ammCurve()` points + `numoenSnapshot()` finite                                                                          | research chart                                        | protocol-unverified                |
| `capital-efficiency`    | exact CK geometric-midpoint endpoint-ratio reference, actual-price CE query, and skew-aware frontier                     | `capitalEfficiency` and research chart marker         | theorem + research-only            |
| `funding`               | `estimateCumulativeFundingProxy()` keeps `basisFraction` separate from `cumulativeFundingProxy`                          | `cumulativeFundingProxy`                              | proxy-only                         |
| `portfolio`             | leg ledger exposes mark/entry cashflow/PnL; formal total stays null while premium/path fee/funding settlement is missing | research chart                                        | research-only                      |
| `order-plan`            | `buildDecisionGraph()` produces finite orders on triggered sample                                                        | execution markers                                     | implemented                        |
| `deviation-score`       | `deviationScore()` z/deviation percentile/two-sided tail finite; no reversion probability                                | strategy state                                        | descriptive-only                   |
| `risk-surface`          | `riskSurface()` Greek curve points finite                                                                                | research chart                                        | implemented query, no execution    |
| `net-lp-efficiency`     | `lpResearchAttribution()` keeps CE separate and only aggregates commensurate return legs                                 | LP pane / research chart                              | research-only, missing-input gated |
| `net-carry`             | `netCarry()` finite and no duplicate time multiplier                                                                     | `netCarry`                                            | proxy-only                         |
| `mean-reversion`        | `meanReversionHalfLife()` returns speed/half-life fields                                                                 | research chart                                        | implemented query, no execution    |
| `gamma-pnl`             | `gammaPnl()` finite                                                                                                      | research chart                                        | implemented query, no execution    |
| `vol-confidence`        | `volConfidence()` SE and CI finite                                                                                       | research chart                                        | implemented query, no execution    |

## Known Boundaries

- `costPath` can remain as a compatibility prop, but visible cost lines now prefer `formulaPath.costAnchor/costUpper/costLower`.
- CK `±84.13%` is a theorem-level marginal CE-loss frontier on the geometric-midpoint endpoint-ratio CE curve in arithmetic symmetric coordinates. `P0` is the width coordinate, not that valuation midpoint. It remains non-executable because it is not current-price CE, probability coverage, fee optimum or profitability optimum.
- `funding` and `net-carry` remain `proxy-only` until real exchange funding schedule and settlement history are wired.
- `liquidity-fingerprint` remains `research-only` and `hybrid-model` when it mixes current price, cost anchor, Delta/LP range and simulated orders. It is still not order book depth, real AMM ticks, or wallet LP NFT composition.
