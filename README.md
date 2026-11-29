# Market Lab

**Zero-Backend Prefix-Causal Cross-Market Quantitative Terminal, Second-Order Microstructure Engine & Interactive WebGL 3D Formula Studio** (`Crypto 5m–1d · US · HK · CN Equities`)

> **Live Terminal:** [https://www.0xff.tools/](https://www.0xff.tools/) · **3D WebGL Formula Studio:** [`?view=formula-studio`](https://www.0xff.tools/?view=formula-studio) · **MathFin Monograph:** [`/paper/mathfin.html`](https://www.0xff.tools/paper/mathfin.html) · **Practitioner Preprint (`arXiv:2611.0XFFv2`):** [`/paper/index.html`](https://www.0xff.tools/paper/index.html) · **ETH Minute Replay:** [`?view=eth-replay`](https://www.0xff.tools/?view=eth-replay) · **A-Share Research Gate:** [`/recommended-pool/`](https://www.0xff.tools/recommended-pool/)

Market Lab is a static, browser-native quantitative research and pre-execution workstation. Every computation—from left-truncation-invariant market state and singularity-free `GetDelta` bands to tridiagonal Ornstein–Uhlenbeck barrier hitting probabilities, path-conditioned limit-order ladders, and GPU-accelerated 3D physical surfaces—runs deterministically in pure client-side JavaScript (`src/domain/`) with zero backend services, zero lookahead bias, and strict separation between executable planning and research layers.

---

## Navigation & Research Preprints

| Surface / Artifact                              | Route / Path                                                                                                                | Scope                                                                                                                                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Main Quantitative Workbench**                 | `/` ([Live](https://www.0xff.tools/))                                                                                       | Cross-market OHLCV (`Crypto 5m–1d`, `US`, `HK`, `CN`), prefix-causal anchors, exponential `GetDelta` corridors, bidirectional strategy HUD, and order plans                                       |
| **WebGL 3D Formula Studio**                     | `?view=formula-studio`                                                                                                      | Lazy-loaded `Three.js` (`vendor-three`) physical laboratory with GPU `Raycaster` picking, 3 real-data 3D scenes, and live Formula PRD perspective inversion                                       |
| **Mathematical Finance Monograph**              | `/paper/mathfin.html` · [ZH Markdown](./docs/paper/market-lab-mathfin-zh.md) · [LaTeX](./docs/paper/market-lab-mathfin.tex) | Formal journal-grade treatment (`Definitions`, `Theorems`, `Proofs`, Counterparty Payoff Duality)                                                                                                 |
| **Practitioner Preprint (`arXiv:2611.0XFFv2`)** | `/paper/index.html` · [ZH Markdown](./docs/paper/market-lab-arxiv-zh.md) · [LaTeX](./docs/paper/market-lab-arxiv.tex)       | Complete v2.0 practitioner monograph featuring _"Seven Plausible Lies That Fooled v1"_ & Formula PRD Matrix; shared [BibTeX](./docs/paper/references.bib) & [Paper Index](./docs/paper/README.md) |
| **ETH Minute Decision Replay**                  | `?view=eth-replay`                                                                                                          | Synchronized minute-level spot, perpetual, five-pool depth, active flow, and cash-ledger replay                                                                                                   |
| **A-Share Research Gate Report**                | `/recommended-pool/`                                                                                                        | Deterministic screening, diagnostic query re-ranking, and external LLM Agent evidence-contract verification                                                                                       |

---

## Core Mathematical Architecture (v2.0 Axioms)

Market Lab v2.0 replaces v1 expanding-prefix heuristics and Padé approximations with singularity-free, left-truncation-invariant, and adverse-selection-aware first-principles operators:

| #     | Axiom & Domain Operator                                                                                                                                     | Mathematical Formulation                                                                                                                                                                                                                                                                           | Structural Guarantee                                                                                                                                                                     |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1** | **Left-Truncation-Invariant Cost State & Yang–Zhang Volatility** (`turnover-ewma-invariant`, $h=16$; `invariantMarketState.js`, `yangZhangVolatility.js`)   | $N_{\text{eff}}(t) = \dfrac{(\sum w_i)^2}{\sum w_i^2}$, $\sigma_{\text{YZ}}^2 = \sigma_{\text{overnight}}^2 + k\,\sigma_{\text{open-close}}^2 + (1-k)\,\sigma_{\text{RS}}^2$, $k = \dfrac{0.34}{1.34 + \frac{N_{\text{eff}}+1}{N_{\text{eff}}-1}}$                                                 | Converges identically on 500-bar vs. 3,000+ bar histories (rel. err. $< 10^{-6}$); captures intrabar wicks and overnight gaps                                                            |
| **2** | **Singularity-Free Exponential `GetDelta` & Bregman Jump Bleed** (`exponentialDeltaBands.js`, `exactConvexityBleed.js`)                                     | $\tau = \dfrac{H_{\text{bars}}}{N_{\text{bars/yr}} \cdot 2\pi}$, $\omega = \sigma_{\text{YZ}}\sqrt{\tau}$, $r_T = e^{4\omega}z$, $C = P\dfrac{(d\cdot r_T - d + 1)^2}{r_T}$, $\Delta V_{\text{exact}}(P\!\to\!P') = V(P) + V'(P)(P'-P) - V(P')$                                                    | Closed-form global inverse `invertExponentialDeltaBand` never returns `null` for any $\omega \in (0,\infty)$; separates Fukasawa-damped diffusion from jump tails                        |
| **3** | **Orthogonal Drift Decomposition & Unified OU Double-Barrier Solver** (`orthogonalMeanReversion.js`, `ouBarrierPassage.js`)                                 | $\Delta \ln P_t = -\kappa_P \tilde{x}_{t-1} + \mu_P + \varepsilon_{P,t}$ vs. $\Delta \ln A_t = +\kappa_A \tilde{x}_{t-1} + \mu_A + \varepsilon_{A,t}$; $\mathcal{L}u = 0,\; \mathcal{L}m = -1$ on $[S_{\text{stop}}, T_{\text{target}}]$                                                           | Hurwicz–Kendall bias correction $\kappa_{P,\text{adj}}$ blocks slow-bear anchor-collapse mirages; $\mathcal{O}(G)$ Thomas solver yields exact hit probability $u(P)$ and duration $m(P)$ |
| **4** | **Conditional $\sqrt{P}$ Ladder, Gap-Floor Sizing & Queue Penetration** (`conditionalLadderOptimizer.js`, `makerLadderRules.js`, `makerLadderExecution.js`) | $e_j = p_{\text{fill},j}[q_{\text{win}\mid j} R_{\text{net}} - (1-q_{\text{win}\mid j}) L_{\text{net}}]$, $w_j^* \propto \max(0,e_j)/\sigma_j$; $w_{\text{pos}} = \min\!\left(1, \dfrac{\text{RiskBudget}}{\max(D_{\text{stop}}, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2f_{\text{slip}})}\right)$ | Zeroes negative-$e_j$ toxic waterfall rungs; caps squeeze-period leverage via $\sigma_{\text{YZ}}$ gap floor; models $\phi_0 = 0.20 \to 1.0$ queue fill & stop-first worst-case replay   |
| **5** | **Dual Physical Ledgers, Mirror Symmetry, Tail Woodbury & Formula PRD** (`dualPhysicalLedger.js`, `tailWoodburyPrecision.js`, `formulaPrdCatalog.js`)       | `cex-perp-mm` (spread + Maker + 8h funding) vs. `onchain-v3-hedged` ($\Delta V_{\text{exact}}$ + taker/gas); $P_t \mapsto P_0^2/P_t$ involution; $\mathcal{O}(Mk^2)$ stress-frame $B^{\text{tail}}, F^{\text{tail}}$ precision                                                                     | Eliminates fictional on-chain fees on CEX perpetuals; enforces 100% long/short mirror symmetry, crash-correlation penalties, and live Counterparty/Perspective switching                 |

> **Pine Parity Isolation:** Legacy `adaptive-prefix` ($\lfloor\sqrt{t+1}\rfloor$) and `mode: 'pade-legacy'` remain strictly isolated for `pnpm run verify:pine` (`30/30`) and historical parity tests. All production workbench panels, strategies, replay, and the 3D Studio execute exclusively on v2 operators.

---

## Interactive Surfaces & Architecture (DDD / MVVM / CQRS)

```mermaid
flowchart LR
  subgraph Domain["src/domain/ (Zero IO · Pure Math · Formula PRD)"]
    MD["market-data/<br/>invariantMarketState · yangZhangVolatility · cost"]
    FM["formulas/<br/>exponentialDeltaBands · exactConvexityBleed<br/>orthogonalMeanReversion · ouBarrierPassage · tailWoodbury"]
    SP["strategy-planning/ & replay/<br/>conditionalLadderOptimizer · dualPhysicalLedger<br/>bidirectional signals · dailyReplay"]
    PRD["formula-research/<br/>formulaPrdCatalog (Counterparty & Perspective Duality)"]
    MD --> FM --> SP
    FM --> PRD
  end

  subgraph Store["src/stores/ & src/composables/ (MVVM / CQRS)"]
    LAB["useLabStore (Pinia)<br/>Unified State · Shallow Revisions · Explicit Actions"]
  end

  subgraph Infra["src/infrastructure/ & src/components/"]
    VELA["@luxalgo/vela WebGL2<br/>Main Chart · v2 Renderer Layer · Native Studies"]
    THREE["Three.js WebGL 3D Studio<br/>?view=formula-studio (lazy vendor-three)"]
    HQ["HQChart (lazy)<br/>Options Greeks & Payoff"]
    PAPER["Dual-Edition Preprints<br/>/paper/mathfin.html & /paper/index.html"]
  end

  SP --> LAB
  PRD --> LAB
  LAB --> VELA
  LAB --> THREE
  LAB --> HQ
  Domain -. "Formulas & Proofs" .-> PAPER
```

### Repository Layout

```txt
src/
  App.vue                         # View router shell (workbench, formula-studio, paper, eth-replay, recommended-pool)
  main.js                         # Vue 3 + Pinia entry
  domain/                         # Pure zero-IO quantitative core (no Vue, Pinia, Three, DOM, or fetch)
    market-data/                  # invariantMarketState.js, yangZhangVolatility.js, cost.js, intradayMicrostructure.js, ohlcv.js
    formulas/                     # exponentialDeltaBands.js, exactConvexityBleed.js, orthogonalMeanReversion.js, ouBarrierPassage.js, tailWoodburyPrecision.js, options.js, lp.js
    formula-research/             # formulaPrdCatalog.js, formulaStudioQuery.js, path/, researchSnapshot.js
    strategy-planning/            # conditionalLadderOptimizer.js, dualPhysicalLedger.js, makerLadder*, directionalTradeExecution.js, portfolioRotation*, orderPlan*
    replay/                       # dailyReplay*.js (worst-case & short execution)
    research-visualization/       # Pure view-model projections for charts & option payoffs
    eth-replay/ & market-impact/  # Synchronized ETH minute replay & microstructure feed models
  infrastructure/
    market-data/                  # Public data clients (binancePublicClient.js)
    charting/                     # Idiomatic @luxalgo/vela plugin layers/studies & HQChart adapters
    webgl/                        # Three.js WebGLRenderer, OrbitControls, GPU Raycaster & 3D scene builders (M4)
  stores/ & composables/          # Unified Pinia useLabStore & CQRS command composables
  components/                     # Compact workbench UI + lazy formula-studio/ & PaperPreprintPage.vue
  styles/                         # Interface-domain CSS modules
  data/                           # stock-index.json (448 indexed instruments), lp-onchain-snapshots.json, generated/
public/
  data/                           # 449 static CSVs (448 indexed in stock-index.json + btcusdt-1d-2017-2025.csv)
  paper/                          # Printable dual-edition HTML preprints (index.html & mathfin.html)
docs/                             # Bounded contexts, architecture, data pipeline, quality gates, and paper sources
scripts/                          # Mechanical boundary/size/CQRS/data/formula/Pine verification & ETL scripts
tests/e2e/                        # Multi-tier and headless Chrome CDP E2E verification suites
```

Further documentation: [Docs Index](./docs/README.md) · [Bounded Context Map](./docs/bounded-context-map.md) · [Architecture](./docs/development/architecture.md) · [Domain Boundaries](./docs/development/domain-boundaries.md) · [Price Reference Map](./docs/development/price-reference-map.md) · [Continuous Impact Feed](./docs/development/continuous-impact-feed.md) · [Formula Evidence](./docs/formula-evidence/README.md).

---

## Developer Workflow & Mechanical Verification Gates

Requires **Node.js `>= 20.10`** and **pnpm `11.1.2`**.

```bash
pnpm install
pnpm run dev           # Generates inline data assets and starts Vite dev server
```

Before merging to `main` (see [Quality Gates](./docs/development/quality-gates.md) & [Release GitFlow](./docs/development/release-gitflow.md)), all eight canonical gates must pass:

```bash
pnpm run check:size             # Target <= 450 lines, hard error > 500 lines across src/
pnpm run check:domain-boundary  # Enforces zero UI/WebGL/DOM/fetch imports in src/domain/ (with --self-test)
pnpm run check:cqrs             # Enforces unidirectional data flow in src/components/ (with --self-test)
pnpm run lint                   # ESLint flat config + Vue + domain import guard
pnpm test                       # Generates data, runs Vitest, Node eth-lp/options/market suites, and skill runtime checks
pnpm run verify:pine            # Pine Script v5 parity & 30/30 equivalence verification
pnpm run audit:formulas         # Python numerical & wiring audits (formula_audit.py, chart_formula_audit.py, formula_wiring_audit.py)
pnpm run build                  # Runs data, size, domain, CQRS, domain-verify checks and bundles static dist/
```

Additional dataset checks:

```bash
pnpm run verify:domain          # Domain numerical invariant verification
pnpm run check:data             # Verifies public/data/*.csv against src/data/stock-index.json
pnpm run check:generated-data   # Verifies inline JS bundle parity in src/data/generated/
pnpm run preview                # Serves built dist/ locally
pnpm run research:live          # Optional loopback collector for local ETH 5m research feed
```

---

## Offline-First Data Pipeline & Static Deployment

1. **Market Data Refresh** (see [Data Pipeline](./docs/development/data-pipeline.md)):
   `public/data/` holds **449** CSV datasets (**448** entries indexed in `src/data/stock-index.json` across A-shares, HK, US, ETFs, and crypto, plus `btcusdt-1d-2017-2025.csv`). Refresh locally via:
   ```bash
   python3 -m pip install -r scripts/requirements-market-data.txt
   pnpm run plan:market-data
   pnpm run refresh:market-data
   ```
   `scripts/fetch-market-data.py` aggregates Binance public klines, BaoStock/AkShare (A-shares), AkShare/Tencent (HK), and Nasdaq/AkShare/Alpha Vantage (US); `scripts/convert-stocks-xlsx.mjs` updates `public/data/*.csv` and `src/data/stock-index.json`; `scripts/csv2js.mjs` (`pnpm run generate:data`) compiles datasets into `src/data/generated/` so production builds never depend on runtime `/data/*.csv` fetches.
2. **A-Share Research Gate Report**:
   `pnpm run generate:recommended-pool` executes deterministic screening and short-hold replay, builds `src/data/recommended-pool-latest.json` with a cryptographic `evidenceDigest`, and renders the static report at `public/recommended-pool/index.html`. External LLM Agent commentary is accepted strictly via `src/data/recommended-pool-agent-review.json` matching the active `evidenceDigest`.
3. **Static Deployment (`dist/`)**:
   Configured declaratively via [amplify.yml](./amplify.yml): installs `pnpm@11.1.2`, runs `pnpm install --frozen-lockfile`, executes `pnpm run build`, and publishes `dist/` directly as static assets.

---

## License & Risk Notice

- **License:** Released under [`AGPL-3.0-or-later`](./LICENSE). Distributing modified versions or operating a modified network service triggers AGPL source-sharing obligations. Commercial closed-source or non-AGPL integrations require separate written licensing.
- **Risk Notice:** Market Lab provides quantitative research, visualization, and pre-execution simulation only. It does not constitute investment advice, automated execution, or a guarantee of returns. Users are responsible for independently verifying market data, model assumptions, and risk limits.
