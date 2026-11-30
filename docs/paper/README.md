# Market Lab 技术文档索引

> **数理证明版 (`mathfin`)**：定义、引理、定理与逐步推导，以及本构校准假设与主客体分类边界  
> **工程推导版 (`index`)**：旧版近似在边界条件下的失效原因、v2.1 算子替换方案与代码对拍索引

本目录与 `public/paper/` 收录 Market Lab 核心算子的技术说明与数理推导文档，所有公式、边界条件与代码模块（`src/domain/`）及单元测试（`v21ExactProofsVerification.test.js`、`v2FirstPrinciplesInvariants.test.js`）保持一致。

## 文档列表

| 版本           | 文件路径                                                             | 说明                                                                    |
| :------------- | :------------------------------------------------------------------- | :---------------------------------------------------------------------- |
| **数理证明版** | [`./market-lab-mathfin-zh.md`](./market-lab-mathfin-zh.md)           | 中文数理推导全文：区分公理假设、定义、完整证明与微观结构经验校准模型    |
| **数理证明版** | [`./market-lab-mathfin.tex`](./market-lab-mathfin.tex)               | 英文 LaTeX 源码（`pdflatex` + `bibtex`）                                |
| **数理证明版** | [`../../public/paper/mathfin.html`](../../public/paper/mathfin.html) | 独立可打印 HTML 页面（`/paper/mathfin.html`，零外部脚本依赖）           |
| **工程推导版** | [`./market-lab-arxiv-zh.md`](./market-lab-arxiv-zh.md)               | 中文工程说明：梳理七处旧版近似的边界问题、替代算子与模块映射            |
| **工程推导版** | [`./market-lab-arxiv.tex`](./market-lab-arxiv.tex)                   | 英文工程说明 LaTeX 源码（`pdflatex` + `bibtex`）                        |
| **工程推导版** | [`../../public/paper/index.html`](../../public/paper/index.html)     | 默认独立可打印 HTML 页面（`/paper/index.html`，可一键切换至数理证明版） |
| **参考文献库** | [`./references.bib`](./references.bib)                               | 共享 BibTeX 文献条目（41 篇）                                           |

## 算子与验证对应表

| 算子与推导内容                                                                     | 实现模块 (`src/domain/`)                                                     | 验证测试                                                                    |
| :--------------------------------------------------------------------------------- | :--------------------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| 成交量加权 EWMA 成本态、West–Welford 方差与加权 Yang–Zhang 波动率 $k^*_w(s_2,s_3)$ | `market-data/invariantMarketState.js`, `market-data/yangZhangVolatility.js`  | `v21ExactProofsVerification.test.js`、`v2FirstPrinciplesInvariants.test.js` |
| 指数型 `GetDelta`、备兑斜率对偶与计价物倒数 Möbius 对合 $\mathcal{I}_{r_T}(d)$     | `formulas/exponentialDeltaBands.js`, `formulas/options.js`                   | `v21ExactProofsVerification.test.js`、`audit:formulas`                      |
| $C^1$ 零边界局部时、Bregman 有限差分与正态死区积分 $\Psi(\eta)$                    | `formulas/exactConvexityBleed.js`, `formulas/frontierMicrostructure.js`      | `v21ExactProofsVerification.test.js`                                        |
| 二元 Stambaugh–Kendall 偏误修正 $\kappa_{P,\text{adj}}$                            | `formulas/orthogonalMeanReversion.js`                                        | `v21ExactProofsVerification.test.js`                                        |
| 对数网格 Bernoulli 指数差分 OU 双吸收壁求解                                        | `formulas/ouBarrierPassage.js`                                               | `v21ExactProofsVerification.test.js`                                        |
| 嵌套停时 $(2d+1)$ 态协方差与非负二次规划挂单权重 $w^*$（分离经验校准参数）         | `strategy-planning/ladderConicKktSolver.js`, `conditionalLadderOptimizer.js` | `v21ExactProofsVerification.test.js`、`conditionalLadderOptimizer.test.js`  |
| 两状态混合分布全方差尾部 Woodbury 精度矩阵                                         | `formulas/tailWoodburyPrecision.js`, `lowRankPrecision.js`                   | `v21ExactProofsVerification.test.js`                                        |
| 双账本隔离与主客体/估计视角分类                                                    | `strategy-planning/dualPhysicalLedger.js`, `formulaPrdCatalog.js`            | `v2SymmetryAndLedgerInvariants.test.js`、`tests/e2e/`                       |
| Pine 脚本双模式（默认 `v2.1 Exact` + 可选 `v1 Legacy Parity`）                     | `bl-esw-pinbar-market-lab.pine`                                              | `pnpm run verify:pine`、`pnpm run verify:pinets`                            |
