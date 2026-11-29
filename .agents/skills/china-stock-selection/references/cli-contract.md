# China Stock Selection CLI Contract

Canonical scripts under `.agents/skills/china-stock-selection/scripts/` read only local `src/data/stock-index.json` and `public/data/*.csv` (no live quotes, fundamentals, or order routing).

## Shared CLI Rules

- Flags use `--key value` (or boolean flag without value -> `true`). Unknown flags, positional args, invalid enum/boolean/numeric values exit `1`.
- Paths resolve from repo root. Both A-share and HK use `tradingDaysPerYear = 242` as annualization basis.
- Adaptive prefix gate (no future rows used):
  - `minimumRequiredRows = max(3, ceil(sqrt(tdpy)))`
  - `analysisWindowRows = min(visibleRows, max(minimumRequiredRows, ceil(sqrt(tdpy * visibleRows))))`
  - `scenarioHorizonSessions = min(visibleRows, ceil(sqrt(visibleRows)))`

## Screen CLI (`screen-cn-stocks.mjs`)

| Flag                                                                                     |    Default | Unit / Values             | Notes                                                                          |
| ---------------------------------------------------------------------------------------- | ---------: | ------------------------- | ------------------------------------------------------------------------------ |
| `--market`                                                                               | `A股,港股` | `A股`, `港股`, `A股,港股` | Comma-separated                                                                |
| `--top`                                                                                  |       `20` | positive integer          | Ordered by `candidateStatus` (`观察 > 等待 > 剔除 > 需刷新数据`), then `score` |
| `--min-rows`                                                                             |   adaptive | positive integer          | Explicit scenario gate (`mode=explicit-scenario`)                              |
| `--option-tenor-sessions`                                                                |    missing | positive integer          | Explicit option expiry; never falls back to `formulaHorizonSessions`           |
| `--format`                                                                               | `markdown` | `markdown` \| `json`      | Output format                                                                  |
| `--require-shebao`                                                                       |     `true` | boolean                   | Applied to A-share only; HK bypasses                                           |
| `--exclude-alcohol` / `--exclude-banks` / `--exclude-realestate` / `--exclude-northeast` |     `true` | boolean                   | Static A-share exclusions                                                      |
| `--index` / `--data-dir` / `--name-map`                                                  | repo paths | path                      | Local input overrides                                                          |

Screen JSON (`schemaVersion=china-stock-selection.screen.v3`) top-level keys: `schemaVersion`, `generatedAt`, `markets`, `top`, `rowGate`, `optionScenario`, `provenance`, `filters`, `freshness`, `audit`, `stateContract`, `researchBoundary` (`status=research-only`, `executionStatus=blocked`), `syntheticCkGeometry`, `ranked[]`, `skipped[]`.

Each `ranked[]` item emits:

- Identity & coverage: `symbol`, `label`, `name`, `nameSource`, `market`, `source`, `dataThrough`, `rows`, `close`, `staleDays`, `freshness`, `provenance`
- 4-state separation: `dataState`/`dataStateReasons`, `score`/`scoreStatus`, `candidateStatus`/`statusReasons`, `executionStatus`/`executionReasons`
- Compact notes: `costNote`, `ckGeometryNote`, `zNote`, `avgAmountRecent`, `avgAmountWindowRows`
- `formula`: `tdpy`, `windowSpec`, `cost`, `deviation`, `deltaBands`, `options`, `gammaConvexity`, `syntheticCkGeometry`, `fingerprint`, `amm`, `funding`, `netCarry`, `volConfidence`, `meanReversion`, `dynamicHolding`, `vixFix`, `orderPlan`.

## Replay & Latest CLI (`replay-short-hold.mjs`)

| Flag                                                                |               Default | Unit / Values                  | Notes                                                                          |
| ------------------------------------------------------------------- | --------------------: | ------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------ | --------------------------- | ------------------------------------------------------- |
| `--profile`                                                         |              `strict` | `strict` \| `swing` \| `combo` | Strict/swing threshold gates (`combo` checks strict then swing)                |
| `--mode`                                                            |              `replay` | `replay` \| `latest`           | `replay` simulates non-overlapping trades; `latest` scans final bar            |
| `--market`                                                          |                 `A股` | `A股`, `港股`, `A股,港股`      | HK bypasses A-share shebao & T+1 lag                                           |
| `--fee`                                                             |              required | `[0, 1)` decimal fraction      | Assumed aggregate round-trip drag (`--fee 0` explicit)                         |
| `--require-shebao`                                                  |               `false` | boolean                        | A-share only                                                                   |
| `--target-mode`                                                     |           `structure` | `structure` \| `fixed`         | `fixed` requires both `--target` and `--max-hold` (`fixedHorizonApplied=true`) |
| `--target` / `--stop`                                               |                 `0.03 | 0.04`/`0.015`                  | `(0,1)` decimal fraction                                                       | Min gross return (`structure`) or fixed target; stop loss fraction |
| `--min-z` / `--ck-geometry-max` / `--max-hl`                        |                    `2 | 2.5`/`3                        | 5`/`12                                                                         | 20`                                                                | scalar / pct / sessions     | Profile entry gates (`--lp-max` accepted as flag alias) |
| `--min-slope` / `--max-slope`                                       |             `-1` / `1 | 0.5`                           | pct points                                                                     | Cost slope gate                                                    |
| `--min-distance` / `--max-distance`                                 |                   `10 | 12`/`16                        | 22`                                                                            | pct points                                                         | Distance below `costAnchor` |
| `--min-entry-gap` / `--max-entry-gap`                               |          `-3` / `0.5` | pct points                     | Next-open gap vs signal close                                                  |
| `--min-rows` / `--format` / `--index` / `--data-dir` / `--name-map` | adaptive / `markdown` | integer / enum / path          | Same as screen                                                                 |

### Structure Horizon, Fill & Fee Rules

- **Finite Quantile Identity**: $q = \frac{\text{costLow} - P_{\text{start}}}{\text{costAnchor} - P_{\text{start}}} \in (0, 1)$, $H_{\text{raw}} = \text{HL} \cdot \log_2\frac{1}{1-q}$, `modelHorizonSessions = ceil(H_raw)`. Signal close exposes provisional $q/H$; `replay` recomputes from `entry.open` (`targetRecomputedAtEntry=true`) and requires full tail through `entryIndex + appliedHorizonSessions`. `latest` reports `modelHorizonStatus=awaiting-next-session-open`.
- **T+1 / T+0 & `stop-first`**: Signal at `T` close -> enter at `T+1` open (`entryIndex = signalIndex + 1`). A-share checks exits starting `T+2` (`settlementLagSessions=1`); HK allows same-day exit check (`settlementLagSessions=0`). Gap-through fills at `row.open`; intrabar dual hits resolve conservatively via `intrabarPolicy=stop-first-conservative-when-both-hit`. Non-overlap reserves `nextAllowedIndex = signalIndex + appliedHorizonSessions + 1`.
- **Fee Drag**: In `replay`, `grossReturn = exitPrice / entryPrice - 1`, `netReturn = grossReturn - feeRate`. In `latest`, `feeAppliedToReturns=false`.

### Unmodeled Mechanisms (Never Promoted to `executable`)

Neither CLI models live bid/ask, depth, slippage, latency, partial fills, price limits, halts, lot sizes, stamp duty/commissions, account equity, margin, survivorship bias, or out-of-sample separation. Output remains research/simulation-only.

Replay JSON (`schemaVersion=china-stock-selection.replay.v4`) top-level keys: `schemaVersion`, `generatedAt`, `config`, `provenance`, `filters`, `freshness`, `audit`, `stateContract`, `researchBoundary`, `syntheticCkGeometry`, `summary`, `trades` (or `signals`), `skipped`.
