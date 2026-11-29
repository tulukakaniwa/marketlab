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

## 核心数学公理（v2.0 第一性原理，全链路零旧算法残留）

1. **左截断无关 $N_{\text{eff}}$ 市场状态与 Yang–Zhang 极差跳空波动率**（`invariantMarketState.js`、`cost.js`、`yangZhangVolatility.js`）：
   - 全站默认采用成交量加权指数衰减记忆与 Kish 有效样本量 $N_{\text{eff}}(t) = \frac{(\sum w_i)^2}{\sum w_i^2}$ 递推 `costAnchor` / `costLow` / `costHigh`（`turnover-ewma-invariant`），保证截断至近 `500` 根与全量 `3,000+` 根 K 线末端相对误差 $< 10^{-6}$。
   - 统一消费 Yang–Zhang 波动率基准：$\sigma_{\text{YZ}}^2 = \sigma_{\text{overnight}}^2 + k\,\sigma_{\text{open-close}}^2 + (1 - k)\,\sigma_{\text{Rogers-Satchell}}^2$，$k = \frac{0.34}{1.34 + \frac{N_{\text{eff}}+1}{N_{\text{eff}}-1}}$，完整捕获盘中插针影线与跨 bar 跳空能量。
   - 旧版 `adaptive-prefix`（$w = \lfloor\sqrt{t+1}\rfloor$）**严格仅限 `verify:pine`（`30/30`）与显式历史对拍测试调用**，生产业务与 UI 严禁回退。
2. **全域无奇点精确指数律 `GetDelta` v2 与精确 Bregman 跳跃差分流血**（`exponentialDeltaBands.js`、`exactConvexityBleed.js`、`options.js`）：
   - 统一消费 `barsPerYear`：$\tau = \frac{H_{\text{bars}}}{N_{\text{bars/year}} \cdot 2\pi}$，$\omega = \sigma_{\text{YZ}}\sqrt{\tau} \in (0, +\infty)$，$r_T = e^{4\omega}z > z$，$C_{\text{long}} = P\frac{(d\cdot r_T - d + 1)^2}{r_T}$，$[P_{\text{low}}, P_{\text{high}}] = [C_{\text{long}}/r_T, C_{\text{long}}\cdot r_T]$（含对称空头对偶带）。
   - 闭式全局逆算子 `invertExponentialDeltaBand`：$r = \sqrt{P_U/P_L}$，$\omega_{\text{implied}} = \frac{1}{4}\ln(r/z)$，$\sigma_{\text{implied}} = \frac{\ln(r/z)}{4\sqrt{\tau}}$，在 $\omega \ge 1$ 极端高波区仍 100% 有界可逆、永不返回 `null`。
   - 精确 Bregman 有限差分损失 $\Delta V_{\text{exact}}(P \to P') = V(P) + V'(P)(P' - P) - V(P') \ge 0$，拆分连续扩散分量（含 Fukasawa 死区阻尼 $e^{-f/\sigma_{\text{diff}}}$）与跳跃尾部分量。
   - 旧版 Padé（`mode: 'pade-legacy'`）**严格仅限 `verify:pine`（`30/30`）调用**。
3. **正交漂移分解与统一 Ornstein–Uhlenbeck 双吸收壁首次穿越**（`orthogonalMeanReversion.js`、`ouBarrierPassage.js`）：
   - 对 $\tilde{x}_t = \ln(P_t/A_t)$ 做正交分解：$\Delta \ln P_t = -\kappa_P \tilde{x}_{t-1} + \mu_P + \varepsilon_{P,t}$ 与 $\Delta \ln A_t = +\kappa_A \tilde{x}_{t-1} + \mu_A + \varepsilon_{A,t}$，对价格主动回归率施以 Hurwicz–Kendall 小样本偏误修正得 $\kappa_{P,\text{adj}}$（$\rho_{P,\text{adj}} = e^{-\kappa_{P,\text{adj}}}$，$\text{HL}_P = \ln 2 / \kappa_{P,\text{adj}}$）；仅当 $\kappa_{P,\text{adj}} > 0$ 且未发生锚点顺向坍塌时承认有效均值回归，彻底拦截慢熊伪回归幻觉。
   - 在双向吸收区间 $[S_{\text{stop}}, T_{\text{target}}]$ 上通过 $\mathcal{O}(G)$ Thomas 三对角求解统一 OU 生成元 $\mathcal{L}$：$\mathcal{L}u = 0$ 得先止盈后止损命中概率 $u(P)$（满足 $u(S)=0, u(T)=1, u+p_{\text{stop}}=1$），$\mathcal{L}m = -1$ 得条件期望持仓周期 $m(P)$。
4. **条件期望最优挂单、双物理账本、多空镜像对称、下尾 Woodbury 与 Formula PRD 对偶**：
   - `optimizeConditionalLadderWeights` 取代硬编码 `[0.25, 0.35, 0.40]`，联合 `solveOuBarrierPassage` 与 Funding-Memory 毒流惩罚计算各 $\sqrt{P}$ 档位边际期望 $e_j$，对负期望深档自动归零（$w_j^* = 0$）。
   - Yang–Zhang 跳空底垫恒定风险仓位：$w_{\text{pos}} = \min\left(1, \frac{\text{RiskBudget}}{\max(\text{StopDistance},\, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slippage}})}\right)$，配合多单 `Math.max` / 空单 `Math.min` 止损不变量与穿透深度排队成交（$\phi_0 = 0.20 \to 1.0$，同根 K 线最坏路径先止损结算）。
   - 双物理账本严格分离：`cex-perp-mm`（双边做市价差捕获 + Maker 费率 + 逆向选择 + 8h 永续资金费率，严禁虚构链上 AMM 池费）vs `onchain-v3-hedged`（精确 $\Delta V_{\text{exact}}$ + 对冲 Taker/滑点/Gas）。
   - 价格倒数镜像 $P_t \mapsto P_0^2 / P_t$（反转费率符号）下，三大策略、挂单与回放保持 100% 多空对称。
   - 下尾压力非对称 Woodbury（`solveTailAwareWoodburyPrecision`）提取 $>1\sigma_{\text{YZ}}$ 下跌帧 $B^{\text{tail}}, F^{\text{tail}}$ 对崩盘高共振标的降权。
   - 结构化 Formula PRD 引擎（`formulaPrdCatalog.js`）为每个核心算子显式建模 `background`、`scenarios`（`whenToUse` / `whenForbidden`）、`counterparties`（Subject / Object / ValueTransfer）与可切换 `perspectives`，实时驱动工作台标签与 3D WebGL 极性反转。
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
