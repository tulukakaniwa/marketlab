# Agent Guide

## 项目形态与静态部署

- 纯静态 Market Lab：Vue 3、JavaScript、Vite、Pinia、`@luxalgo/vela`（`0.8.3`）、`Three.js`（`0.187.0`）、`HQChart`、pnpm。
- 构建产物纯静态部署：`pnpm run build` 生成 `dist/`（含 `/paper/` 与 `/recommended-pool/` 静态子页）。
- 主工作台保持紧凑、低噪；长篇数理推导与实证研究归档于 `docs/paper/` 及可打印双版本预印本（`/paper/mathfin.html` 与 `/paper/index.html`），真 WebGL 3D 物理实验室按需懒加载于 `?view=formula-studio`（独立 `vendor-three` chunk）。

## 架构分层（DDD / MVVM / CQRS）

- `src/domain/`：纯第一性原理数学算子、左截断不变市场状态、日内微观结构、策略状态机、回放、下尾 Woodbury 轮动与结构化 Formula PRD 目录（`formulaPrdCatalog.js`）。**严禁**引入 `vue`、`pinia`、`three`、`@luxalgo/vela`、`hqchart`、`lightweight-charts`、`pinets`、`jquery` 或任何 DOM / Storage / `fetch`；`market-data/` 严禁反向依赖上层领域模块。
- `src/infrastructure/`：外部公开数据源客户端（`binancePublicClient.js`）、地道 `@luxalgo/vela/plugin` 单例图层/原生研究与 `HQChart` 适配器（`charting/`），以及 `Three.js` WebGL 渲染引擎（`webgl/`，负责 `WebGLRenderer`、`OrbitControls`、GPU `Raycaster`、显存释放与非 WebGL 降级）。
- `src/stores/` & `src/composables/`：统一 Pinia Store（`useLabStore`）与轻量 Composable；计算/查询路径保持纯函数可测，状态变更/行情拉取/回放命令/视角切换全部收口到显式 Pinia Action，严禁跨组件 27-prop 透传与 `{ deep: true }` 轮询。
- `src/components/`：紧凑工作台组件（`TopBar`、`VelaChart`、`ChartStrategyBar`、`LeftPanel`、`ComputeDrawer`、`PortfolioRotationDialog`）及按需懒加载 `formula-studio/`、`PaperPreprintPage.vue`；组件禁止直写业务公式、禁止用 `v-model` 直接篡改 Store 属性（`check:cqrs` 强制单向数据流）。
- `src/styles/`、`src/data/`、`public/data/`、`public/paper/`：按界面域拆分的样式、构建期内联数据索引及静态预印本页面。

## 核心数学公理（v2.1 精确算子与形式化证明体系，全链路零旧算法残留）

1. **左截断无关 $N_{\text{eff}}$ 市场状态与加权最小方差 Yang–Zhang 波动率**（`invariantMarketState.js`、`cost.js`、`yangZhangVolatility.js`）：
   - 全站默认采用成交量加权指数衰减记忆、West–Welford 在线方差递推与 Kish 有效样本量 $N_{\text{eff}}(t) = \frac{(\sum w_i)^2}{\sum w_i^2}$ 递推 `costAnchor` / `costLow` / `costHigh`（`turnover-ewma-invariant`），保证截断至近 `500` 根与全量 `3,000+` 根 K 线末端相对误差 $< 10^{-6}$。
   - 统一消费一致权重 Yang–Zhang 波动率基准：$\sigma_{\text{YZ}}^2 = \sigma_{\text{overnight}}^2 + k^*_w\,\sigma_{\text{open-close}}^2 + (1 - k^*_w)\,\sigma_{\text{Rogers-Satchell}}^2$，其中 $s_2 = W_2/W_1^2,\; s_3 = W_3/W_1^3$，精确高斯二次型迹最小方差权重 $k^*_w = \frac{0.34\,s_2(1-s_2)^2}{0.34\,s_2(1-s_2)^2 + 2(s_2 - 2s_3 + s_2^2)}$（`optimalWeightedYzK`，等权时精确退化为 `kishWeight`），严禁将异质成交量权重 $N_{\text{eff}}$ 混入时间 EWMA 波动率。
   - 旧版 `adaptive-prefix`（$w = \lfloor\sqrt{t+1}\rfloor$）**严格仅限 `verify:pine`（`30/30`）与显式历史对拍测试调用**，生产业务与 UI 严禁回退。
2. **全域无奇点指数律 `GetDelta`、Möbius 倒数对合与 Meyer–Itô–Lévy 死区流血**（`exponentialDeltaBands.js`、`exactConvexityBleed.js`、`options.js`）：
   - 统一消费 `barsPerYear`：$\tau = \frac{H_{\text{bars}}}{N_{\text{bars/year}} \cdot 2\pi}$，$\omega = \sigma_{\text{YZ}}\sqrt{\tau} \in (0, +\infty)$，$r_T = e^{4\omega}z > z$，$C_{\text{long}} = P\frac{(d\cdot r_T - d + 1)^2}{r_T}$，$[P_{\text{low}}, P_{\text{high}}] = [C_{\text{long}}/r_T, C_{\text{long}}\cdot r_T]$。现金备兑斜率对偶满足 $V'(P_0; C_{\text{long}}, r_T) = +d$ 与 $V'(P_0; C_{\text{short}}, r_T) - 1 = -d$；计价物倒数变换 $\mathcal{J}(P)=P_0^2/P$ 诱导精确 Möbius 对合 $\mathcal{I}_{r_T}(d) = \frac{1-d}{d(r_T-1)+1}$（`mobiusReciprocalDelta`，唯一自对偶不动点 $d^*(r_T) = \frac{1}{\sqrt{r_T}+1}$）。
   - 闭式全局逆算子 `invertExponentialDeltaBand`：$r = \sqrt{P_U/P_L}$，$\omega_{\text{implied}} = \frac{1}{4}\ln(r/z)$，$\sigma_{\text{implied}} = \frac{\ln(r/z)}{4\sqrt{\tau}}$，在 $\omega \ge 1$ 极端高波区仍 100% 有界可逆、永不返回 `null`。
   - 因 $V \in C^1(\mathbb{R}_{>0})$ 在 $\{C/r, Cr\}$ 无斜率跳变，边界局部时恒为零；精确 Bregman 有限差分损失 $\Delta V_{\text{exact}}(P \to P') = V(P) + V'(P)(P' - P) - V(P') \ge 0$ 拆分已实现 `exPostBleed` 与单步比例死区超越期望 `exAnteBleed`（闭式高斯超越衰减 $\Psi(\eta) = \mathbb{E}[(|X|-\eta)_+^2] = 2[(1+\eta^2)\bar{\Phi}(\eta)-\eta\phi(\eta)]$，通过 Kummer 级数与两步消去 Laplace 连分式 `gaussianDeadbandAttenuation` 无相消计算至 $< 10^{-14}$）。
   - 旧版 Padé（`mode: 'pade-legacy'`）**严格仅限 `verify:pine`（`30/30`）调用**。
3. **二元 Stambaugh–Kendall 正交偏误修正与对数坐标 Bernoulli 指数流 OU 求解器**（`orthogonalMeanReversion.js`、`ouBarrierPassage.js`）：
   - 对 $\tilde{x}_t = \ln(P_t/A_t)$ 做正交分解：$\Delta \ln P_t = -\kappa_P \tilde{x}_{t-1} + \mu_P + \varepsilon_{P,t}$ 与 $\Delta \ln A_t = +\kappa_A \tilde{x}_{t-1} + \mu_A + \varepsilon_{A,t}$，基于二元残差投影斜率 $\hat{\gamma}_{Pu} = \frac{\mathrm{SSE}_P - \mathrm{SSE}_{PA}}{\mathrm{SSE}_P - 2\mathrm{SSE}_{PA} + \mathrm{SSE}_A}$ 与 $\hat{\rho}_x = 1 - (\hat{\kappa}_P + \hat{\kappa}_A)$ 执行精确 Stambaugh–Kendall 小样本偏误修正 $\kappa_{P,\text{adj}} = \hat{\kappa}_P - \hat{\gamma}_{Pu}\frac{1+3\hat{\rho}_x}{T-3}$（静态锚点精确退化为 Kendall 修正，无噪路径偏误归零）；仅当 $\kappa_{P,\text{adj}} > 0$ 且未发生锚点顺向坍塌时承认有效均值回归。
   - 在均匀对数价格网格 $y_i = \ln S_{\text{stop}} + i\Delta y$ 上离散常系数扩散 $D_y = \frac{1}{2}\sigma_{\text{bar}}^2$ 与含 Itô 项漂移 $\mu_y(y_i) = -\kappa_P(y_i - \ln A) + \mu_A$，采用 Bernoulli 指数流生成函数 $B(z) = \frac{z}{e^z - 1}$ 与局部尺度函数插值通过 $\mathcal{O}(G)$ Thomas 求解 $\mathcal{L}u = 0, \mathcal{L}m = -1$，对对数鞅（$\mu_A=0$）、原价鞅（$\mu_A=-\frac{1}{2}\sigma_{\text{bar}}^2$）及倒数镜像 $\mathcal{J}(P)=P_0^2/P$ 均达到 $< 10^{-14}$ 机器精度精确。
4. **强马尔可夫嵌套停时圆锥 KKT 挂单、双物理账本、全方差尾部 Woodbury 与本构校准边界**：
   - `optimizeConditionalLadderWeights` 联合 `ladderConicKktSolver.js` 构造嵌套停时事件链 $F_d \subseteq \dots \subseteq F_1$ 的 $(2d+1)$ 状态离散概率测度与半正定协方差 $\Sigma \succeq 0$，并对正则化目标求解精确 Markowitz–Tobin 圆锥 KKT 二次规划 $\min_{z \ge 0}\frac{1}{2}z^\top \Sigma_{\text{reg}} z - e^\top z,\; w^* = z^*/(\mathbf{1}^\top z^*)$（互补松弛残差 $< 10^{-13}$，负边际期望深档严格 $w_j^*=0$）。
   - Yang–Zhang 跳空底垫恒定风险仓位：$w_{\text{pos}} = \min\left(1, \frac{\text{RiskBudget}}{\max(\text{StopDistance},\, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slippage}})}\right)$，配合多单 `Math.max` / 空单 `Math.min` 止损不变量与穿透深度排队成交（$\phi_0 = 0.20 \to 1.0$，同根 K 线最坏路径先止损结算）。微观结构经验参数（毒流惩罚系数、排队穿透底数、跨周期重叠权重）必须诚实标注为**本构校准模型（Constitutive Calibration Model）**，严禁伪装成先验定理。
   - 双物理账本严格分离：`cex-perp-mm`（双边做市价差捕获 + Maker 费率 + 逆向选择 + 8h 永续资金费率，严禁虚构链上 AMM 池费）vs `onchain-v3-hedged`（精确 $\Delta V_{\text{exact}}$ + 对冲 Taker/滑点/Gas）。
   - 价格倒数镜像 $P_t \mapsto P_0^2 / P_t$（反转费率符号）下，三大策略、对数收益挂单与回放保持 100% 多空对称。
   - 全方差定律尾部 Woodbury（`solveTailAwareWoodburyPrecision`）对两体制混合分布 $(1-\alpha)\mathbb{P}_0 + \alpha\mathbb{P}_{\text{tail}}$ 提取含体制均值偏移修正的精确增广因子方差 $F^{\text{tail}}_{\text{exact}} = \max(\text{minFactorVar},\; \mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mathbb{E}[r_m\mid\mathcal{C}]^2)$，对崩盘高共线标的施加负偏精度联合持仓惩罚。
   - 结构化 Formula PRD 引擎（`formulaPrdCatalog.js`）严格区分双边零和现金流结算守恒与统计估计器原对偶风险决策视角，实时驱动工作台标签与 3D WebGL 极性反转。
5. **语义隔离与风险分层**：
   - 严禁混用 `markPrice`、`entryPrice`、`costAnchor`、`strikePrice`、`startPrice`。
   - Black-Scholes / Bachelier、LP 库存、funding 与资本效率属于风险层与组合层，缺输入保持 `null`。

## 严禁官僚化与旧代码残留（Zero-Legacy & Zero-Damping）

- **禁止**引入 `legacyAliases`、`deprecatedInputs`、`claimClassContract` 等兼容演戏与字段套娃。
- **禁止**编写 `readFileSync` 正则扫描源码文本的脆弱剧场测试，禁止手工维护跨文件导出登记表，禁止保留已清理的伪中心/伪卡尔曼/`KDJ`/`RSI` 等垃圾模型。
- **禁止**在图表层对 `@luxalgo/vela` 做全局 `WeakMap` 猴补丁、`${++sequence}` 一次性假指标注册、`drawings.toJSON()/fromJSON()` 往返同步或 `{ deep: true }` 监听；统一使用 `@luxalgo/vela/plugin` 单例图层与 `useLabStore` 浅层版本推送，清除旧版五中心按钮与误导性 `止盈 0%` 状态条。

## 产品边界与文件尺寸

- 主工作台保持紧凑（标签、单位、状态、风险提示与来源标记）；`?view=formula-studio` 必须由 `useLabStore` 真实行情与 `cursor` 驱动，禁止脱离行情的玩具沙盒。
- 静态子页三端路由铁律：凡新增 `public/<subpage>/index.html`（如 `/paper/`、`/recommended-pool/`），必须同步配齐：① 直链指向精确对象键 `/<subpage>/index.html`；② `vite.config.js` 的 `STATIC_DIR_ROUTES`（`dev` 与 `preview` 重写）；③ `useAppSurface.js` 与 `App.vue` 应用内表面兜底。
- 源文件尽量 `<= 450` 行（`check:size` 硬上限 `500` 行），超限前按职责拆分。

## GitFlow、提交纪律与高信号验证门禁

- `main` 只放可发布静态版本；所有开发从 `main` 拉 `feature/<scope>`（修复用 `hotfix/<scope>`），提交前确认工作区无截图或临时日志，使用 `feat:`/`fix:`/`docs:`/`build:`/`test:` 提交信息。
- 启动无网络沙盒子智能体前，若涉及新增 npm 包，必须在父会话先行安装落盘至 `node_modules` 并配好 `manualChunks` 与 `check:domain-boundary` 守卫。
- **严禁**在提交信息、代码、注释、配置文件或文档中添加任何 `Co-Authored-By` AI 署名或 AI 工具品牌引用；仓库仅维护本 `AGENTS.md` 作为唯一规范。
- 合并前 8 项核心门禁全绿：`pnpm run check:size`、`pnpm run check:domain-boundary`、`pnpm run check:cqrs`、`pnpm run lint`、`pnpm test`、`pnpm run verify:pine`、`pnpm run audit:formulas`、`pnpm run build`。
