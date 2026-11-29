# Market Lab Quantitative Preprint Suite (`arXiv:2611.0XFFv1`)

> **Harvesting Curvature Without Getting Flattened: A Unified Prefix-Causal Calculus of Perpetual Concentrated-Liquidity Bands, Finite-Quantile AR(1) Stopping, and $\sqrt{P}$ Impulse Execution**  
> **曲率收租、有限分位回归与上蒸汽压路机指南：基于严格前缀因果算子的二阶跨市场量化状态机**

本目录与静态发布路径 `public/paper/` 收录了 **Market Lab** 的完整 arXiv 风格量化金融预印本套件（`q-fin.TR · q-fin.MF · q-fin.PM`）。论文所有公式、定理、状态切换边界及历史 Bug 尸检案例均与 `src/domain/` 生产纯函数代码及自动化机械验证套件保持 **100% 逐符号精确对齐**。

## 版本索引（Editions）

| 版本形态                                 | 文件路径                                                         | 说明与使用方式                                                                                                                                                                      |
| :--------------------------------------- | :--------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **中文旗舰全文版（Markdown + LaTeX）**   | [`./market-lab-arxiv-zh.md`](./market-lab-arxiv-zh.md)           | 含完整第 1–9 节、学术演化谱系（1973–2026）、Mermaid 状态机与 DDD 架构图、附录 A 补充证明与附录 B 五大历史 Bug 尸检报告                                                              |
| **国际英文预印本源码（LaTeX）**          | [`./market-lab-arxiv.tex`](./market-lab-arxiv.tex)               | 标准 `article` 类 Overleaf / arXiv 可编译源码（`pdflatex` + `bibtex`）                                                                                                              |
| **BibTeX 参考文献库**                    | [`./references.bib`](./references.bib)                           | 涵盖 Black–Scholes (1973)、Woodbury (1950) 至 Lambert、Milionis–Moallemi–Roughgarden、Cartea–Drissi–Monga、Fukasawa (2026)、Kim & Hansen (2026) 等 20 篇核心文献                    |
| **零依赖可打印学术排版页（HTML + SVG）** | [`../../public/paper/index.html`](../../public/paper/index.html) | 部署后直接访问 `/paper/`（或本地 `pnpm run dev` 访问 `/paper/index.html`），零外部 CDN 依赖、严格 CSP/离线兼容，内置 3 幅精确矢量数学插图，支持 `Cmd/Ctrl + P` 一键导出 A4 学术 PDF |

## 核心定理与源码机械验证追踪表

| 论文定理 / 算子                                                                                                       | 生产实现模块 (`src/domain/`)                                                | 机械验证与回归门禁                                               |
| :-------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------- | :--------------------------------------------------------------- |
| 前缀因果分形成本锚（分块 Neumaier）与双重置 Welford VWAP / Kim–Hansen 时槽去噪                                        | `market-data/cost.js`, `intradayMicrostructure.js`, `intradaySessions.js`   | `verify:pine` (`< 1e-10`), `PREFIX_CAUSAL_PATH` 钢印             |
| **定理 1**：单调 AR(1) 有限分位回归周期 $H_{\text{bars}} = \lceil \text{HL}\log_2(1/(1-q)) \rceil$ 与渐近套牢股东悖论 | `formulas/shortHold.js`, `formulas/recoveryHorizonAudit.js`                 | `formalTheorems.test.js` (Theorem 1), `pine-equivalence.test.js` |
| **定理 2**：`GetDelta` 走廊、$(1-d)$ 空头对偶、负曲率 $V''(P) < 0$ 与精确逆双射 `invertDeltaBand`                     | `formulas/options.js`, `formulas/deltaBandOperators.js`                     | `formalTheorems.test.js` (Theorem 2), `audit:formulas`           |
| **定理 3 & 4**：CK 回文四次根式拐点 $x^* = \frac{\sqrt{5+2\sqrt{10}}}{4}$ 与带持仓成本 Bachelier 平价                 | `formulas/capitalEfficiency.js`, `formulas/deltaBandOperators.js`           | `formalTheorems.test.js` (Theorems 3 & 4)                        |
| **定理 5 & 6**：吸收壁首次穿越守恒、$\sqrt{P}$ 等曲率 `[0.25, 0.35, 0.40]` 梯队与恒定风险预算消方差税                 | `market-model/firstPassage.js`, `strategy-planning/makerLadderExecution.js` | `formalTheorems.test.js` (Theorems 5 & 6)                        |
| 三态无缝切换状态机（收租 $\leftrightarrow$ 跳上压路机突破 $\leftrightarrow$ 插针狙击）与截面轮动                      | `strategy-planning/intradayLpHybridEngine.js`, `portfolioRotationEngine.js` | `calculationBugRegressions.test.js`, `check:domain-boundary`     |
| Woodbury 低秩精度矩阵 $O(Mk^2)$ 与 2026 前沿微观结构算子（Fukasawa 摩擦 LVR / Cartea 脉冲迟滞 / Funding 偏置）        | `formulas/lowRankPrecision.js`, `formulas/frontierMicrostructure.js`        | `algebraicInvariants.test.js`, `frontierInvariants.test.js`      |
