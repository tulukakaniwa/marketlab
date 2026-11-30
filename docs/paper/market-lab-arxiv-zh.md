# Market Lab 核心算子工程说明：旧版近似的边界缺陷与精确重构

**Market Lab Engineering Notes: Boundary Failure Modes of Legacy Approximations and Exact Operator Replacements**

> **Document**: `Market Lab · Technical Notes` · Revised 30 Nov 2026 (v2.1 Operator Specification)  
> **Authors**: Market Lab Engineering Group  
> **Scope**: Market Microstructure · Quantitative Pricing Operators · Portfolio Risk Allocation  
> **Code & Verification**: `src/domain/` · `v21ExactProofsVerification.test.js` · `v2FirstPrinciplesInvariants.test.js` · `ladderConicKktSolver.js` · `bl-esw-pinbar-market-lab.pine` (Legacy Reference)

---

## 摘要（Abstract）

量化策略工程中常见的一类隐性风险，是各子模块在独立假设下各自成立，但组合进入实盘边界工况时相互失效：集中流动性模型在计算重平衡损耗（LVR）时常忽略离散跳空跨越区间边界的有限差分偏差，并将同计价物备兑斜率对偶与倒数计价变换混为一谈；极差波动率与限价挂单执行模块常忽略异质成交量权重对时间自由度的干扰以及多档位触发止损时的路径正相关性；均值回归估计量在自适应成本锚随价格同向漂移时容易产生表观平稳偏误；而截面风险分配若仅依赖平稳期样本协方差，则会低估极端下跌帧中的尾部共线性与体制均值偏移方差。

在早期版本（v1）的边界压力测试与回放复核中，我们定位了七处旧版近似算子的失效模式：依赖样本起点索引的 $\lfloor\sqrt{t+1}\rfloor$ 窗口、在无标度波动 $\omega \ge 1$ 处发散并返回 `null` 的有理 Padé `GetDelta` 近似、慢速下行趋势中成本锚下移导致的表观均值回归、固定 `[0.25, 0.35, 0.40]` 挂单权重在单边穿透下的逆向选择亏损、中心化永续合约误计链上 AMM 池费、窄止损距离下缺乏跳空底垫的仓位放大，以及平稳期因子协方差对极端时段尾部共振的低估。在后续 v2.1 迭代中，系统进一步消除了早期重构中的近似简化，统一收敛为闭式或严格凸规划算子。

本文档说明 **Market Lab v2.1** 在严格前缀因果（Strictly Prefix-Causal）与纯静态前端架构下的五组核心算子：（1）基于 **Kish 有效样本量** $N_{\text{eff}}(t) = (\sum w_i)^2/\sum w_i^2$ 的 `turnover-ewma-invariant` 左截断不变成本态（$h=16$，500 与 3,000 根 K 线末端相对误差 $< 10^{-6}$），配合分离时间权重的**高斯二次型迹最小方差 Yang–Zhang 波动率** $k^*_w(s_2, s_3)$（`optimalWeightedYzK`）；（2）在正半轴光滑可逆的指数型 `GetDelta`（$r_T = e^{4\omega}z$ 与闭式逆映射 $\omega_{\text{imp}} = \frac{1}{4}\ln(r/z)$）、计价物倒数变换诱导的 **Möbius 对合** $\mathcal{I}_{r_T}(d) = \frac{1-d}{d(r_T-1)+1}$，以及由 $V \in C^1(\mathbb{R}_{>0})$ 零边界局部时导出的 **Meyer–Itô–Tanaka 精确 Bregman 损耗** $\Delta V_{\text{exact}}$ 与无相消 Laplace 连分式高斯死区超越函数 $\Psi(\eta)$；（3）**二元 Stambaugh–Kendall 正交偏误修正** $\kappa_{P,\text{adj}}$ 耦合有限分位持有周期门禁（定理 1），以及常扩散对数坐标 **Bernoulli 指数流 $\mathcal{O}(G)$ Thomas 双吸收壁求解器**（在 $G=16$ 粗网格上对对数鞅、原价鞅与倒数镜像的数值误差均 $< 10^{-14}$）；（4）基于强马尔可夫 **$(2d+1)$ 态嵌套停时滤子协方差** $\Sigma \succeq 0$ 的 **Markowitz–Tobin 圆锥 KKT 挂单权重** $w^*$（互补松弛残差 $< 10^{-13}$），并明确区分**数学定理**与**本构经验校准模型（Constitutive Calibration Models）**；（5）物理隔离的**双结算账本**（`cex-perp-mm` 与 `onchain-v3-hedged`）、价格倒数对合 $P_t \mapsto P_0^2/P_t$ 下的多空镜像对称，以及由**全方差定律**导出的两体制混合下尾 Woodbury 精度算子 $F^{\text{tail}}_{\text{exact}} = \max(v_{\min}, \mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mathbb{E}[r_m\mid\mathcal{C}]^2)$。此外，8 个核心算子按**双边零和结算守恒（Class I）**与**统计估计器原对偶风险视角（Class II）**组织为结构化 Formula PRD 目录，驱动按需加载的三维公式曲面视图（`?view=formula-studio`）。

**关键词**：左截断不变性；迹最优 Yang–Zhang 波动率；指数 `GetDelta` 与 Möbius 对合；Meyer–Itô–Tanaka 死区损耗；Stambaugh–Kendall 正交均值回归；对数坐标 Bernoulli OU 双壁；嵌套停时圆锥 KKT；本构校准模型；全方差下尾 Woodbury；Formula PRD

---

## 1. 背景与文献脉络：跨模块假设冲突与工程收口

在 15 分钟级永续合约或高波动股票截面中，单笔交易的净期望同时取决于波动率估计、区间曲率损耗、成本锚漂移方向、限价单队列穿透深度与资金费率结算。1949–2026 年间，数理金融、计量经济学与计算物理文献分别给出了各子问题的理论工具，但在工程实现中往往存在五处跨模块衔接缺口：

1. **集中流动性曲率与计价物对偶**：自 Uniswap v3 引入区间流动性以来，Lambert (2024) 讨论了集中流动性头寸与永续期权的复制关系，Milionis, Moallemi & Roughgarden (2022, 2024) 给出瞬时重平衡损失 $\text{LVR}_0 = \frac{1}{2}\sigma^2 P^2 |V''(P)|$，Fukasawa et al. (2026) 分析了比例手续费死区。但工程实现常混淆同计价物现金备兑斜率反射 $(1-d)$ 与倒数计价物 Möbius 变换，或仅用局部二阶泰勒展开近似跨区间边界的大幅跳空损耗。
2. **极差波动率与被动限价执行**：Garman & Klass (1980)、Rogers & Satchell (1991) 与 Yang & Zhang (2000) 利用开高低收信息改进了含跳空与长影线时的波动率估计；在执行侧，Cartea, Drissi & Monga (2025)、Cont, Kukanov & Stoikov (2014) 与 Bouchaud et al. (2018) 分析了脉冲控制迟滞带、队列位置穿透与逆向选择，但简化回测仍常假设触价即 100% 成交，并忽略多档位挂单在单边下跌中的共损协方差。
3. **小样本均值回归与内生移动锚**：Ornstein–Uhlenbeck (OU) 过程给出连续时间半衰期表达，但 Hurwicz (1950)、Kendall (1954) 与 Stambaugh (1999) 证明自回归与预测回归存在小样本偏误；当参考锚点本身为随价格更新的成交量加权均线时，单方程价差回归会将锚点顺向漂移误判为价格均值回归。
4. **高 Péclet 数双壁偏微分方程离散**：在算术价格网格上离散几何扩散既破坏对数倒数对称，又引入空间变扩散截断误差；在强漂移低扩散区域，中心差分可能失去单调性。转换至常扩散对数坐标 $y = \ln P$ 并采用 Scharfetter & Gummel (1969) / Il'in (1969) 的 Bernoulli 指数流格式与局部尺度函数插值，可同时保证 M-矩阵非负性与粗网格双鞅精确性。
5. **两体制尾部协方差与增广精度矩阵**：Embrechts et al. (2002) 指出平稳期线性相关无法刻画极端行情下的尾部同步下跌；在低秩因子结构下（Woodbury, 1950；稠密矩阵乘法复杂度下界见 Alman et al., 2026），将常规体制与尾部压力帧混合时必须计入两体制条件均值偏移对总协方差的贡献。

| 学术脉络与代表文献                                                 | 精确数学结构（v2.1 算子形式）                                                                                                  | 旧版近似或常见实现局限                                            | Market Lab v2.1 纯函数算子 (`src/domain/`)                                        |
| :----------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------- | :-------------------------------------------------------------------------------- |
| Kish (1965); West (1979); Girsanov (1960); Yang & Zhang (2000)     | 成本态 $N_{\text{eff}} = \frac{S_W^2}{S_{W2}}$；时间加权迹最优 $k^*_w(s_2, s_3)$                                               | `sqrt(t+1)` 依赖样本起点；成交量 $N_{\text{eff}}$ 混入时间波动率  | `invariantMarketState.js`, `yangZhangVolatility.js` (`optimalWeightedYzK`)        |
| Black–Scholes (1973); Carr–Madan (2001); Lambert (2024)            | $r_T = e^{4\omega}z$；备兑斜率 $(1-d)$ 与倒数 Möbius 对合 $\mathcal{I}_{r_T}(d)$                                               | Padé 在 $\omega \ge 1$ 发散返回 `null`；混淆备兑反射与倒数计价物  | `exponentialDeltaBands.js` (`mobiusReciprocalDelta`, `neutralSelfDualDelta`)      |
| Bregman (1967); Revuz–Yor (1999); Milionis (2024); Fukasawa (2026) | $V \in C^1 \Rightarrow$ 零局部时；$\Delta V_{\text{exact}} \ge 0$；连分式 $\Psi(\eta) = \mathbb{E}[(\lvert X\rvert-\eta)_+^2]$ | 局部泰勒忽略跨界跳空；启发式 $e^{-f/\sigma}$ 死区与大 $\eta$ 相消 | `exactConvexityBleed.js` (`gaussianDeadbandAttenuation`), `dualPhysicalLedger.js` |
| Hurwicz (1950); Kendall (1954); Stambaugh (1999)                   | 二元正交分解 $\hat{\gamma}_{Pu}$ 与 $\kappa_{P,\text{adj}} = \hat{\kappa}_P - \hat{\gamma}_{Pu}\frac{1+3\hat{\rho}_x}{T-3}$    | 移动锚顺向漂移造成表观回归；单方程修正扭曲无噪收敛路径            | `orthogonalMeanReversion.js` (`computeStambaughKendallBias`)                      |
| Scharfetter–Gummel (1969); Il'in (1969); Taussky (1949)            | 对数网格 $y_i = \ln S + i\Delta y$，Bernoulli 流 $B(z) = \frac{z}{e^z-1}$ 与 `wScale`                                          | 算术网格破坏倒数对称且丢失粗网格双鞅节点外精度                    | `ouBarrierPassage.js` (`bernoulliFluxFunction`, `solveOuBarrierPassage`)          |
| Tobin (1958); Cont et al. (2014); Bouchaud (2018); Cartea (2025)   | $(2d+1)$ 态嵌套停时协方差 $\Sigma \succeq 0$ + 圆锥 KKT；校准层显式隔离                                                        | 固定 `[0.25,0.35,0.40]` 逆向选择；对角配权忽略深浅档共损相关性    | `ladderConicKktSolver.js`, `conditionalLadderOptimizer.js`, `makerLadderRules.js` |
| Woodbury (1950); Embrechts (2002); Alman et al. (2026)             | 全方差混合 $F^{\text{tail}}_{\text{exact}} = \mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mathbb{E}[r_m\mid\mathcal{C}]^2$        | 漏计两体制均值偏移方差或混淆加性压缩与混合负交叉精度              | `tailWoodburyPrecision.js`, `portfolioRotationEngine.js`, `formulaPrdCatalog.js`  |

---

## 2. 旧版模型的七处近似缺陷与修正方案 (Seven Legacy Approximations and Revisions)

本节逐项说明旧版（v1）算子在边界条件或非平稳行情下的具体数学失效机制，以及 v2.1 采用的替代算子。

### 问题 2.1：移动成本锚引起的表观均值回归偏误

- **失效机制**：旧版对相对偏离 $x_t = (P_t - A_t)/A_t$ 直接拟合零截距一阶自回归 $x_i = \rho x_{i-1} + \varepsilon_i$，并依据 $0 < \hat{\rho} < 1$ 判定价格向成本锚 $A_t$ 回归。在持续单边阴跌（如 $P_t = P_0 e^{-\mu t}$）中，价格并未反弹，但自适应成本锚 $A_t$ 随时间向价格方向下移，导致价差 $x_t$ 被动收敛，单方程 AR(1) 仍会输出显著的回归系数（例如 $\hat{\rho} \approx 0.88$）并在下行趋势中误触发逆势买单。
- **算子修正（`orthogonalMeanReversion.js`）**：对对数偏离 $\tilde{x}_t = \ln(P_t/A_t)$ 建立价格增量与锚点增量的双方程正交分解（$\Delta \ln P_t$ 与 $\Delta \ln A_t$），通过 **Stambaugh (1999)–Kendall (1954) 二元残差投影** $\hat{\gamma}_{Pu}$ 扣除耦合小样本偏误得到 $\kappa_{P,\text{adj}}$（静态锚点下退化为经典 Kendall 修正，无噪指数收敛路径下偏误项严格为零），同时要求 $t_{\text{stat},P} \ge 2.5$ 且未检测到锚点顺向坍塌（`anchorCollapseDetected === false`）。

### 问题 2.2：前缀样本起点依赖与异质权重混用

- **失效机制**：旧版 `cost.js` 使用 $w_{\text{cost}}(t) = \lfloor\sqrt{t+1}\rfloor$ 作为自适应窗口。该公式虽满足前缀无未来函数要求，但依赖数据切片起点索引 $t$：当接口返回最近 `limit=500` 根 K 线时末端窗口为 $w_{\text{cost}} = 22$，而读取本地 `3,000` 根历史缓存时同一时间戳窗口变为 $w_{\text{cost}} = 54$，导致状态估计随请求长度变化。此外，若将异质成交量 Kish $N_{\text{eff}}$ 代入时间波动率的自由度系数，单根异常放量 K 线会使有效样本量逼近 $1^+$，干扰时间方差估计。
- **算子修正（`invariantMarketState.js` & `yangZhangVolatility.js`）**：成本态采用半衰期 $h=16$ 的 `turnover-ewma-invariant` 递推成交量加权锚与成交量 Kish $N_{\text{eff}}$（`500` 与 `3,000` 根 K 线末端相对误差 $< 10^{-6}$）；波动率态独立维护时间指数衰减权重矩 $s_2 = W_2/W_1^2, s_3 = W_3/W_1^3$，使用高斯二次型迹最小方差权重 $k^*_w(s_2, s_3)$（`optimalWeightedYzK`）。旧版 `adaptive-prefix` 仅保留于 `verify:pine` 历史脚本兼容对拍测试中。

### 问题 2.3：Padé 有理近似奇点与计价物倒数对偶差异

- **失效机制**：旧版以有理 Padé 近似 $r(\omega) = \left(\frac{1+\omega}{1-\omega}\right)^2 z$ 计算 `GetDelta` 价格带，当 $\omega = \sigma\sqrt{\tau} \to 1^-$ 时分母趋零发散，代码在 $\omega \ge 1$ 时直接返回 `null`，导致高波动行情下价格带缺失；同时区间凸性损耗仅用局部二阶泰勒近似，忽略跨边界跳空。此外，斜率反射 $d \mapsto 1-d$ 仅对应同计价物备兑空头，在计价物倒数映射 $\mathcal{J}(P) = P_0^2/P$ 下由于 $1/P$ 的非线性凸性（Siegel 效应），当 $P_0 = 100, r_T = 2, d = 0.3$ 时，多头带 $[42.25, 169]$ 的倒数镜像 $[59.17, 236.69]$ 对应隐含斜率为 $7/13 \approx 0.5385$，而非 $1 - d = 0.7$（对应 $[72.25, 289]$）。
- **算子修正（`exponentialDeltaBands.js` & `exactConvexityBleed.js`）**：采用在 $(0, +\infty)$ 上光滑可逆的指数波比 $r_T = e^{4\omega}z$ 与闭式逆算子 $\omega_{\text{imp}} = \frac{1}{4}\ln(r/z)$；明确区分同计价物现金备兑斜率对偶（$1-d$）与倒数计价物 **Möbius 对合** $\mathcal{I}_{r_T}(d) = \frac{1-d}{d(r_T-1)+1}$（`mobiusReciprocalDelta`）；利用 $V \in C^1(\mathbb{R}_{>0})$ 边界零局部时性质，以精确 Bregman 有限差分 $\Delta V_{\text{exact}}$ 核算事后 `exPostBleed`，并以无相消 Laplace 连分式高斯死区超越函数（`gaussianDeadbandAttenuation`，相对误差 $< 10^{-14}$）核算事前 `exAnteBleed`。

### 问题 2.4：静态挂单权重与嵌套停时路径相关性缺失

- **失效机制**：旧版将 $\sqrt{P}$ 三档限价单权重固定为 `[0.25, 0.35, 0.40]`，假设最低价触及挂单价即 100% 成交，且持有周期评估与首达双壁概率计算未统一；即便按单档独立期望做对角配权，也会忽略路径嵌套约束——当最深第 3 档被打穿并触及止损壁时，较浅的第 1、2 档必然已在同一轮下跌中先期全部成交并共同承担止损。温和回调仅浅档部分成交（队列尾部穿透率底数 $\phi_0 = 0.20$），而大幅单边穿透则令全档位同步满仓止损。
- **算子修正（`ouBarrierPassage.js`、`ladderConicKktSolver.js` & `conditionalLadderOptimizer.js`）**：在常扩散对数网格 $y = \ln P$ 上用 Bernoulli 指数流与 `wScale` 局部尺度插值联立求解吸收概率 $u(P)$ 与平均首达步数 $m(P)$（粗网格双鞅误差 $< 10^{-14}$）；在嵌套停时事件链 $F_d \subseteq \dots \subseteq F_1$ 上构造 **$(2d+1)$ 态离散概率测度与半正定协方差** $\Sigma \succeq 0$，求解 **Markowitz–Tobin 圆锥二次规划 KKT**（净边际期望 $e_j \le 0$ 的深档严格取 $w_j^* = 0$，KKT 互补松弛残差 $< 10^{-13}$），回放层配合本构校准的 $\phi_0 = 0.20 \to 1.0$ 穿透深度成交与同根 K 线最坏路径先止损规则。

### 问题 2.5：中心化永续合约与链上做市账本混用

- **失效机制**：旧版 `intraday-lp-hybrid` 在中心化永续合约 15m 行情上直接引用链上 AMM 池费率 `lpFeeTier` 估算被动收益，且部分策略分支隐含 `side === 'buy'` 单向多头假设。中心化限价订单簿的真实损益由双边排队价差、Maker 手续费、逆向选择与每 8 小时一次的资金费率构成，并不存在链上流动性池手续费分成。
- **算子修正（`dualPhysicalLedger.js` & 对称策略层）**：物理隔离 **`cex-perp-mm`**（双边做市价差捕获 + Maker 费率 + 逆向选择损耗 + 8h 永续资金费率，不含链上池费）与 **`onchain-v3-hedged`**（真实池费减去精确 $\Delta V_{\text{exact}}$、对冲 Taker 滑点与 Gas 成本）；在对数对称收益 $R_j, L_j$ 与对数 OU 求解器支撑下，三组双向策略、限价梯队与回放引擎在价格倒数变换 $P_t \mapsto P_0^2/P_t$（同步反转费率符号）下满足多空镜像对称。

### 问题 2.6：窄止损距离下的仓位放大效应

- **失效机制**：旧版恒定风险预算仓位采用 $w_t = \min(1, \mathcal{B}_{\text{risk}} / d_{\text{stop},t})$。当盘整末期结构止损距离 $d_{\text{stop}}$ 收窄至 $0.1\%$ 时，给定 $4\%$ 风险预算会直接输出 $100\%$ 满仓名义敞口；一旦随后发生越过止损价的隔夜或跨周期跳空（如 $3\%$），实际亏损将远超预设风险预算。
- **算子修正（`makerLadderRules.js`）**：在风险分母中引入 Yang–Zhang 极差波动率跳空底垫（本构校准系数 $k_{\text{gap}} = 2.0$），取 $\max(d_{\text{stop}},\, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slippage}})$，限制极窄名义止损下的杠杆放大。

### 问题 2.7：平稳期协方差低估尾部共振与混合均值偏移

- **失效机制**：旧版截面 Woodbury 精度分配使用全样本平滑协方差评估分散化程度，允许多个平稳期低相关但高下尾 $\beta^-$ 的资产同时获得高权重；在资金费率结算叠加超过 $-1\sigma_{\text{YZ}}$ 下跌的压力帧中，截面相关性显著上升。同时，若在常规与尾部两体制混合模型中直接使用未中心修正的条件二阶矩，会遗漏体制间均值偏移带来的附加方差。
- **算子修正（`tailWoodburyPrecision.js`）**：对两体制混合分布 $(1-\alpha)\mathbb{P}_0 + \alpha\mathbb{P}_{\text{tail}}$ 应用**全方差定律**，导出含尾部均值偏移修正的增广因子方差 $F^{\text{tail}}_{\text{exact}} = \max(v_{\min}, \mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mathbb{E}[r_m\mid\mathcal{C}]^2)$，在 $\mathcal{O}(Mk^2)$ 复杂度内通过负非对角交叉精度项抑制尾部高共线组合权重，并保留 $\beta_i^{\text{tail}} < 0$ 负相关资产的对冲权重。

---

## 3. 核心算子数学定义与本构校准边界（Core Operators and Calibration Boundaries）

### 3.1 左截断不变 `turnover-ewma-invariant` 与一致时间权重 Yang–Zhang 波动率

在严格前缀因果约束（`PREFIX_CAUSAL_PATH`）与统一年化基数 $N_{\text{bars/year}}(m, \Delta m) \in \{365, 252, 242\} \times \frac{M_{\text{session}}}{\Delta m}$（`tdpy.js`）下，`invariantMarketState.js` 移除依赖绝对起点索引 $t$ 的 $\lfloor\sqrt{t+1}\rfloor$，采用半衰期 $h = 16$（衰减因子 $\beta = 2^{-1/16}$，近端尺度 $h_{\text{recent}} = \max(2, \sqrt{h}) = 4$）的成交量加权递推累加器：

$$S_W(t) = \beta S_W(t-1) + V_t, \qquad S_{W2}(t) = \beta^2 S_{W2}(t-1) + V_t^2, \qquad S_{WP}(t) = \beta S_{WP}(t-1) + V_t \tilde{P}_t \tag{3.1}$$

其中典型价格 $\tilde{P}_t = (H_t + L_t + C_t)/3$（$V_t = 0$ 时平稳回退至等权 EWMA，无效 K 线沿用前态不污染累加器）。中枢成本锚与成交量 **Kish (1965) 有效样本量**定义为：

$$A_t = \frac{S_{WP}(t)}{S_W(t)}, \qquad N_{\text{eff}}(t) = \frac{S_W(t)^2}{S_{W2}(t)}, \qquad w_{\text{cost}}(t) = \max\!\big(5, \operatorname{round}(N_{\text{eff}}(t))\big) \tag{3.2}$$

由于截断边界前的历史权重按 $\beta^L = 2^{-L/16}$ 指数衰减（当 $L = 500$ 时 $2^{-500/16} \approx 3.9 \times 10^{-10}$），传入 `500` 根与 `3,000+` 根 K 线的末端状态相对误差 $< 10^{-6}$。

**成交量权重与时间波动率权重的分离。** 在波动率计算端（`yangZhangVolatility.js`），单根 K 线的对数跳空 $o_t = \ln(O_t/C_{t-1})$、实体 $c_t = \ln(C_t/O_t)$ 与 Rogers–Satchell (1991) 极差项 $\text{RS}_t = \max(0, u_t(u_t - c_t) + d_t(d_t - c_t))$ 按**纯时间几何衰减权重** $\tilde{w}_i = \beta^{t-i}$ 通过 **West (1979)–Welford (1962) 在线递推**累计权重幂和 $W_1 = \sum \tilde{w}_i,\; W_2 = \sum \tilde{w}_i^2,\; W_3 = \sum \tilde{w}_i^3$（与批量公式误差 $< 10^{-13}$）。若将异质成交量 $N_{\text{eff}}$ 代入时间波动率的自由度校正，单根异常放量 K 线会使 $N_{\text{eff}}$ 趋近 $1^+$，干扰 Bessel 无偏分母与组合权重。

进一步，对任意归一化时间权重 $w_i = \tilde{w}_i / W_1$（记 $s_2 = W_2/W_1^2,\; s_3 = W_3/W_1^3$），`yangZhangVolatility.js` 实现了**高斯二次型迹最小方差权重** `optimalWeightedYzK`：

$$s_2 = \frac{W_2}{W_1^2}, \quad s_3 = \frac{W_3}{W_1^3}, \quad k^*_w(s_2, s_3) = \frac{0.34\,s_2(1 - s_2)^2}{0.34\,s_2(1 - s_2)^2 + 2(s_2 - 2s_3 + s_2^2)}, \quad \sigma_{\text{YZ,bar}}^2 = \sigma_o^2 + k^*_w\sigma_{\text{OC},w}^2 + (1 - k^*_w)\sigma_{\text{RS},w}^2 \tag{3.3}$$

式 (3.3) 基于以下三条概率性质：

1. **布朗桥条件指数律、Girsanov 漂移无关性与塔性质零协方差**：给定开收盘端点 $c_i$，带漂移几何布朗运动的条件桥由 Girsanov 定理消去漂移 $\mu$，且由布朗桥反射极值律有 $u_i(u_i - c_i) \sim \mathrm{Exp}(2/\sigma^2) \perp c_i$（下影线同理），故 $\mathbb{E}[\text{RS}_i \mid c_i] = \sigma^2$ 与 $c_i$ 独立；再由条件期望**塔性质（Tower Property）**得 $\mathrm{Cov}(\sigma_{\text{OC},w}^2, \sigma_{\text{RS},w}^2) = \mathbb{E}\big[\sigma_{\text{OC},w}^2\,\mathbb{E}[\sigma_{\text{RS},w}^2 - \sigma^2 \mid \{c_i\}]\big] \equiv 0$。将去均值加权开收方差写为高斯二次型 $c^\top Q c$（$\mathrm{tr}(Q) = 1,\; \mathrm{tr}(Q^2) = \frac{s_2 - 2s_3 + s_2^2}{(1 - s_2)^2}$），即得 $\mathrm{Var}(\sigma_{\text{OC},w}^2) = 2\sigma^4\frac{s_2 - 2s_3 + s_2^2}{(1 - s_2)^2}$ 与 $\mathrm{Var}(\sigma_{\text{RS},w}^2) = V_{\text{RS}}\sigma^4 s_2$（$V_{\text{RS}} = 0.34$），最小化凸组合方差给出 $k^*_w(s_2, s_3)$；
2. **等权退化一致性**：当等权 $w_i = 1/n$ 时，$s_2 = 1/n,\; s_3 = 1/n^2$，$s_2 - 2s_3 + s_2^2 = \frac{n-1}{n^2}$ 且 $(1-s_2)^2 = \frac{(n-1)^2}{n^2}$，分子分母约去 $(n-1)/n^2$ 后退化为经典公式 $k^*_w(1/n, 1/n^2) = \frac{0.34}{1.34 + \frac{n+1}{n-1}} \equiv \text{\texttt{kishWeight}}(n)$（数值误差 $< 10^{-14}$）；
3. **日内时槽能量一致性**：`intradaySessions.js` 基于严格 $< t$ 的 Kim & Hansen (2026) 经验贝叶斯收缩（$\lambda_0 = 3$）采用 $\text{barEnergy}_t = o_t^2 + 0.34 c_t^2 + 0.66\,\text{RS}_t$，保留长影线 K 线（$c_t = 0$ 但 $\text{RS}_t > 0$）的盘中振幅信息。

---

### 3.2 指数型 `GetDelta`、两类空头对偶关系与 $C^1$ 边界无相消死区损耗

基于无标度时间变量 $\tau = \frac{H_{\text{bars}}}{N_{\text{bars/year}} \cdot 2\pi}$ 与 $\omega = \sigma_{\text{YZ}}\sqrt{\tau} \in (0, +\infty)$，`exponentialDeltaBands.js` 采用满足时间半群可加性的指数波比：

$$r_T = e^{4\omega} z > z \ge 1, \qquad C_{\text{long}}(P_0, d, r_T) = P_0 \frac{(d\cdot r_T - d + 1)^2}{r_T}, \qquad [P_{\text{low}}, P_{\text{high}}] = \left[\frac{C_{\text{long}}}{r_T},\; C_{\text{long}}\cdot r_T\right] \tag{3.4}$$

在低波动极限 $\omega \to 0^+$ 下，$\ln(r_{\text{Padé}}/r_T) = \frac{4}{3}\omega^3 + \mathcal{O}(\omega^5)$ 三阶一致；在 $\omega \ge 1$ 高波动区域，$e^{4\omega}$ 保持光滑有界，配合**闭式对数逆算子** `invertExponentialDeltaBand`（$C_{\text{imp}} = \sqrt{LU},\; r = \sqrt{U/L},\; \omega_{\text{imp}} = \frac{1}{4}\ln(r/z),\; \sigma_{\text{imp}} = \omega_{\text{imp}}/\sqrt{\tau},\; d_{\text{long,imp}} = \operatorname{clamp}_{[0,1]}\!\big(\frac{\sqrt{U/P_0}-1}{r-1}\big)$）在 $\sigma \in [0.01, 50.0]$ 范围内往返误差 $< 10^{-11}$。

**现金备兑斜率反射与计价物倒数 Möbius 对合的区分。** 由 Uniswap v3 虚拟储备价值函数 $V(P; C, r) = \frac{2\sqrt{PCr} - P - C}{r - 1}$ 及其一阶导数 $V'(P; C, r) = \frac{\sqrt{Cr/P} - 1}{r - 1} \in [0, 1]$，式 (3.4) 在现价 $P_0$ 处满足多头局部斜率 $V'(P_0; C_{\text{long}}, r_T) = +d$。构造空头对偶时需区分两种不同操作：

- **（A）同计价物现金备兑空头斜率对偶（Covered-Short Slope Duality）**：取 $r_{\text{short}} = 1/r_T$，有 $C_{\text{short}}(P_0, d, r_T) \equiv C_{\text{long}}(P_0, 1 - d, r_T)$，即持有剩余斜率 $(1-d)$ 的 LP 头寸同时做空 1 单位标的（价值 $C_{\text{short}} + P - V(P; C_{\text{short}}, r_T)$），在 $P_0$ 处的净 Delta 斜率满足 $V'(P_0; C_{\text{short}}, r_T) - 1 = (1 - d) - 1 = -d$；
- **（B）计价物倒数变换 $\mathcal{J}(P) = P_0^2 / P$ 与 Möbius 对合（`mobiusReciprocalDelta`）**：将多头价格带 $[P_{\text{low}}, P_{\text{high}}]$ 映射到倒数计价空间 $\mathcal{J}([P_{\text{low}}, P_{\text{high}}]) = [P_0^2/P_{\text{high}},\, P_0^2/P_{\text{low}}]$ 时，几何宽度比 $\sqrt{U'/L'} = r_T$（即隐含波动率 $\sigma_{\text{imp}}$）保持不变，而隐含斜率参数服从 **Möbius 分式线性对合**：

$$\mathcal{I}_{r_T}(d) = \frac{1 - d}{d(r_T - 1) + 1}, \qquad \mathcal{I}_{r_T}\!\big(\mathcal{I}_{r_T}(d)\big) \equiv d, \qquad d^*(r_T) = \frac{1}{\sqrt{r_T} + 1}, \qquad \mathcal{I}_{r_T}(d) - (1 - d) = -\frac{d(1 - d)(r_T - 1)}{d(r_T - 1) + 1} < 0 \tag{3.5}$$

其中 $d^*(r_T)$（`neutralSelfDualDelta`）是使 $C_{\text{long}}(P_0, d^*, r_T) \equiv P_0$ 的唯一自对偶中性不动点，负差值对应计价物变换中的 **Siegel 凸性项**：例如取 $P_0 = 100, r_T = 2, d = 0.3$，多头带为 $[42.25, 169]$（$C_{\text{long}} = 84.5$），其倒数镜像 $[10000/169, 10000/42.25] \approx [59.17, 236.69]$ 对应的隐含斜率为 $\mathcal{I}_2(0.3) = \frac{7}{13} \approx 0.5385 \neq 0.7$（而 $1 - d = 0.7$ 给出的是 $C_{\text{short}} = 144.5$ 的备兑区间 $[72.25, 289]$）。

**Meyer–Itô–Tanaka 零边界局部时与无相消 Laplace 连分式死区损耗（`exactConvexityBleed.js`）。** 分段拼接后 $V(P; C, r)$ 的左、右一阶导数在 $P = C/r$ 处同为 $1$，在 $P = Cr$ 处同为 $0$，即 $V(\cdot; C, r) \in C^1(\mathbb{R}_{>0})$ 全局一阶连续可微，边界斜率跳变为零 $[V']_{C/r} = [V']_{Cr} = 0$。由凹函数 **Meyer–Itô–Tanaka 公式**（Revuz & Yor, 1999; Protter, 2005），边界局部时项 $\frac{1}{2}[V']_a\,\mathrm{d}L_t^a(P) \equiv 0$。任意步长下的重平衡损耗由非负 **Bregman (1967) 有限差分散度**给出：

$$\Delta V_{\text{exact}}(P \to P') = \max\!\Big(0,\; V(P) + V'(P)(P' - P) - V(P')\Big) \ge 0 \tag{3.6a}$$

在比例手续费 $f$ 构成的套利死区内，单步对数扩散 $Z = \sigma_{\text{diff,bar}}X$（$X \sim \mathcal{N}(0, 1)$）仅当 $|Z| > f$ 时触发套利重平衡。记无量纲费波比 $\eta = f / \sigma_{\text{diff,bar}} \ge 0$，经两次分部积分可得替代旧版启发式 $e^{-\eta}$ 的闭式高斯死区超越衰减因子 `gaussianDeadbandAttenuation`：

$$\Psi(\eta) = \mathbb{E}\!\Big[(|X| - \eta)_+^2\Big] = 2\Big[(1 + \eta^2)\bar{\Phi}(\eta) - \eta\phi(\eta)\Big] = \frac{2\phi(\eta)R_2(\eta)}{\eta\big(\eta + R_2(\eta)\big) + 1} \in (0, 1], \qquad R_2(\eta) = \cfrac{2}{\eta + \cfrac{3}{\eta + \cfrac{4}{\eta + \cdots}}} \tag{3.6b}$$

当 $\eta \ge 1.5$ 时，直接计算 $(1+\eta^2)\bar{\Phi}(\eta) - \eta\phi(\eta)$ 会产生显著相减有效数字损失；式 (3.6b) 右端对 Mills 比执行两步 Laplace 连分式代数消去，配合 $\eta < 1.5$ 的正项 Kummer 级数，在 $\eta \in [0, +\infty)$ 上保持相对误差 $< 10^{-14}$。代码区分**事前期望损耗** `exAnteBleed`（$\frac{1}{2}|V''(P)|P^2\sigma_{\text{diff,bar}}^2\Psi(\eta) + \text{expectedJumpBleed}$）与观测到 `nextPrice` 后的**事后已实现损耗** `exPostBleed` $= \Delta V_{\text{exact}}(P \to P')$。风险层同时保留 CK 回文四次根式拐点 $x^*(1) = \frac{\sqrt{5+2\sqrt{10}}}{4} \approx 0.8413$ 与现货持仓平价希腊字母。

---

### 3.3 二元 Stambaugh–Kendall 正交偏误修正、有限分位周期与对数坐标 Bernoulli OU 求解器

为消除移动锚顺向漂移造成的表观回归及单方程偏误修正失真，`orthogonalMeanReversion.js` 对对数偏离 $\tilde{x}_t = \ln(P_t / A_t)$ 执行双回归正交分解：

$$\Delta \ln P_t = -\kappa_P \tilde{x}_{t-1} + \mu_P + \varepsilon_{P,t}, \qquad \Delta \ln A_t = +\kappa_A \tilde{x}_{t-1} + \mu_A + \varepsilon_{A,t} \tag{3.7}$$

相减即得耦合状态方程 $\tilde{x}_t = (\mu_P - \mu_A) + \rho_x \tilde{x}_{t-1} + u_t$，其中状态持续度 $\rho_x = 1 - (\kappa_P + \kappa_A)$，复合残差 $u_t = \varepsilon_{P,t} - \varepsilon_{A,t}$。由 **Stambaugh (1999)** 二元预测回归残差正交投影 $\varepsilon_{P,t} = \gamma_{Pu} u_t + \eta_t$（$\mathrm{Cov}(\eta_t, u_t) = 0$）联立 **Kendall (1954)** 自相关偏误 $\mathbb{E}[\hat{\rho}_x - \rho_x] = -\frac{1 + 3\rho_x}{T} + \mathcal{O}(T^{-2})$，可得小样本修正算子 `computeStambaughKendallBias`：

$$\hat{\gamma}_{Pu} = \frac{\mathrm{SSE}_P - \mathrm{SSE}_{PA}}{\mathrm{SSE}_P - 2\,\mathrm{SSE}_{PA} + \mathrm{SSE}_A}, \qquad \hat{\rho}_x = 1 - (\hat{\kappa}_P + \hat{\kappa}_A), \qquad \kappa_{P,\text{adj}} = \hat{\kappa}_P - \hat{\gamma}_{Pu}\frac{1 + 3\hat{\rho}_x}{T - 3}, \qquad \text{HL}_P = \frac{\ln 2}{\kappa_{P,\text{adj}}} \tag{3.8}$$

式 (3.8) 满足两项边界一致性：（i）当锚点恒定（$A_t \equiv A_0 \implies \mathrm{SSE}_A = \mathrm{SSE}_{PA} = 0$）时，$\hat{\gamma}_{Pu} \equiv 1$，代数退化为经典 Kendall 修正 $\frac{T\hat{\kappa}_P - 4}{T - 3}$；（ii）在无随机噪声的确定性指数松弛轨迹上（$\mathrm{SSE}_u = 0 \implies \hat{\gamma}_{Pu} = 0$），随机回归元偏误项归零 $\kappa_{P,\text{adj}} \equiv \hat{\kappa}_P$，不产生过修正；$\mathcal{O}(1)$ 流式增量追踪器与批量 OLS 误差 $< 10^{-13}$。仅当 $\kappa_{P,\text{adj}} \in (0, 1)$、$t_{\text{stat},P} \ge 2.5$ 且 `anchorCollapseDetected` 为假时，**定理 1（有限分位回归周期，`shortHold.js`）** 输出有效持有周期：

$$H_{\text{raw}}(q) = \text{HL}_P \cdot \log_2\!\left(\frac{1}{1 - q}\right), \qquad H_{\text{bars}}(q) = \left\lceil \text{HL}_P \cdot \log_2\!\left(\frac{1}{1 - q}\right) \right\rceil, \qquad q \in (0, 1) \tag{3.9}$$

> **工程注记 3.1（分位数边界权衡：$q \to 1^-$ 周期发散与 $q \to 0^+$ 过早保本）**：由式 (3.9)，取 $q = 0.68$（约 $1.64\,\text{HL}_P$）可覆盖约三分之二的回归空间并保持有限持有期；若令 $q \to 1^-$ 要求完全回归成本锚，期望等待步数按 $-\log_2(1-q) \to +\infty$ 发散（代码通过 `asymptotic-quantile-horizon-infinite` 拦截）。反之，若在微幅有利波动后（$q \to 0^+$）立即将止损上移至入场成本价，相当于在扩散过程局部时密集点附近设置吸收壁，显著降低到达目标价前的存活概率；因此均值回归分支在完成 $68\%$ 目标进展后才上移保护止损，顺势突破分支在浮盈超过 $2.5R$ 后才移动保本。

在双吸收壁概率与首达时间计算中，`ouBarrierPassage.js` 转换至**均匀对数价格网格** $y_i = \ln L + i\Delta y$（$L = \min(S, T),\; U = \max(S, T),\; \Delta y = \ln(U/L)/G$），对数扩散系数为常数 $D_y = \frac{1}{2}\sigma_{\text{YZ,bar}}^2 > 0$，含 Itô 项漂移为 $\mu_y(y_i) = -\kappa_{P,\text{adj}}(y_i - \ln A) + \mu_A$：

$$\mathcal{L}_y f(y) = D_y f''(y) + \mu_y(y) f'(y), \qquad B(z) = \frac{z}{e^z - 1} > 0, \qquad z_i = \frac{\mu_y(y_i)\Delta y}{D_y}, \qquad \alpha_i = \frac{D_y}{\Delta y^2}B(z_i), \quad \gamma_i = \frac{D_y}{\Delta y^2}B(-z_i) \tag{3.10}$$

通过 **Bernoulli 指数流生成函数** $B(z)$（`bernoulliFluxFunction`）构造不可约对角占优 M-矩阵（$\beta_i = \alpha_i + \gamma_i$），由无相消比率递推 $q_i = \frac{\alpha_i q_{i-1}}{\gamma_i + \alpha_i q_{i-1}} \in (0, 1)$ 的 $\mathcal{O}(G)$ **Thomas 算法**同时求解 $\mathcal{L}_y u = 0$ 与 $\mathcal{L}_y m = -1$；对落在节点间的现价 $y_{\text{spot}} \in [y_k, y_{k+1}]$（相对位置 $s = (y_{\text{spot}} - y_k)/\Delta y$），采用**局部尺度函数插值** $w_{\text{scale}} = \frac{e^{-z_{\text{cell}} s} - 1}{e^{-z_{\text{cell}}} - 1}$ 计算 $u(P_0) = (1 - w_{\text{scale}})u_k + w_{\text{scale}}u_{k+1}$。在 $G = 16$ 粗网格非节点处，该格式对**对数鞅**（$\mu_A = 0 \implies u = \frac{\ln(P_0/S)}{\ln(T/S)}$）、**原价鞅**（$\mu_A = -\frac{1}{2}\sigma_{\text{YZ,bar}}^2 \implies u = \frac{P_0 - S}{T - S}$）及**倒数镜像映射** $\mathcal{J}(P) = P_0^2/P$ 的数值误差均 $< 10^{-14}$。

---

### 3.4 强马尔可夫 $(2d+1)$ 态嵌套停时圆锥 KKT 挂单与本构校准边界

分批限价挂单若假设各档位独立成交与独立盈亏，会遗漏深层档位触及止损时浅层档位已全部成交并同步亏损的正协方差结构。

在 $\sqrt{P}$ 凹性插值梯队 $P_k^{\text{sqrt}} = \big((1-t_k)\sqrt{P_{\text{start}}} + t_k\sqrt{P_{\text{end}}}\big)^2$ 上，`ladderConicKktSolver.js` 与 `conditionalLadderOptimizer.js` 将挂单档位由浅至深排序，形成嵌套停时事件链 $F_d \subseteq F_{d-1} \subseteq \dots \subseteq F_1$（单调触档概率 $1 \ge p_1 \ge \dots \ge p_d \ge 0,\; p_{d+1} := 0$），并采用满足 $\mathcal{J}(P) = P_0^2/P$ 倒数不变性的对数净收益 $R_j = \max(0, |\ln(T/P_j)| - f)$ 与净亏损 $L_j = |\ln(P_j/S)| + f + 2f_{\text{slip}}$。按“止盈前触及的最深档位 $r$”将样本空间划分为 **$2d + 1$ 个互斥完备状态**（未触任何档 $\pi_0 = 1 - p_1$，以及每个穿透壳层 $\Delta p_r = p_r - p_{r+1} \ge 0$ 下的前 $r$ 档盈利态 $\pi_{r,+}$ 与亏损态 $\pi_{r,-}$）。在常漂移扩散下，该划分满足**强马尔可夫尺度恒等式** $\sum_{r=j}^{d-1}(p_r - p_{r+1}) + p_d u(P_d) \equiv p_j u(P_j)$（数值误差 $< 10^{-13}$），离散测度协方差矩阵 $\Sigma = \mathrm{Cov}_\pi(X) \succeq 0$ 保持构造性半正定。

剔除净边际期望 $e_j \le 0$ 的档位（置 $w_j^* = 0$）并加入对角风险正则项 $\Sigma_{\text{reg}} = \Sigma + 0.25\operatorname{diag}(\max(L_j^2, \sigma_{\text{bar}}^2))$ 后，由非负象限锥上的 **Markowitz–Tobin 切线分离定理**（Tobin, 1958），最大化组合夏普比等价于求解严格凸圆锥二次规划（`solveConicSharpeKkt`）：

$$z^* = \arg\min_{z \ge 0}\left[\frac{1}{2}z^\top \Sigma_{\text{reg}} z - e^\top z\right], \qquad w^* = \frac{z^*}{\mathbf{1}^\top z^*}, \qquad \Big|\min\!\big(z_i^*, (\Sigma_{\text{reg}}z^* - e)_i\big)\Big| < 10^{-13} \tag{3.11}$$

> **先验数学定理与本构经验校准模型（Constitutive Calibration Models）的边界**：系统明确区分严格导出的数学关系与盘口经验参数。以下四组参数在代码与文档中均定性为**可替换的本构经验校准模型**：（i）资金费率拥挤度逆向选择衰减 $\exp\!\big(-0.35\cdot\text{excess}\cdot(0.1 + \delta_j^2)\big)$（阈值 $5\,\text{bps}$）；（ii）被动限价单零穿透队尾成交率底数 $\phi_0 = 0.20 \to 1.0$（`computeQueuePenetrationFill`）；（iii）CEX 做市半点差倍数（$\max(0.45\sigma_{\text{bar}}, 2.5 f_{\text{maker}})$）、Maker 费率折算比、跳空底垫系数 $k_{\text{gap}} = 2.0$ 与 $6f_{\text{roundtrip}}$ 费率门槛；以及（iv）截面与跨周期重叠惩罚权重 $(0.50, 0.35)$。它们根据微观结构统计标定，不作为先验公理表述。

---

### 3.5 双结算账本、倒数镜像对称与全方差定律下尾 Woodbury

1. **双结算账本隔离（`dualPhysicalLedger.js`）**：**`cex-perp-mm`** 核算双边排队价差捕获、Maker 费率、逆向选择冲击与 `8h` 永续资金费率现金流（不含链上池费）；**`onchain-v3-hedged`** 扣减精确 Bregman 损耗 $\Delta V_{\text{exact}}$、对冲 Taker 滑点与 Gas 成本，准入条件为 `Carry_net > 1.15 * BleedRate`。
2. **价格倒数镜像对称**：在 $\mathcal{J}: P_t \mapsto P_0^2 / P_t$（反转费率与漂移符号）下，$\sigma_{\text{YZ}}^2$ 保持不变，指数 `GetDelta` 经 Möbius 对合 $\mathcal{I}_{r_T}(d)$ 保持隐含波动率与几何中心对偶，对数坐标 OU、对数收益梯队 $(R_j, L_j)$ 与三组双向策略（日内偏离承接、波动率压缩突破、双账本做市对冲）均满足多空镜像对称。
3. **全方差定律两体制混合下尾 Woodbury（`tailWoodburyPrecision.js`）**：筛选基准回报低于 $-\theta_{\text{tail}}\sigma_{\text{YZ},m}$ 的尾部压力帧 $\mathcal{C}$，在两体制混合分布 $\mathbb{P}_{\text{mix}} = (1 - \alpha)\mathbb{P}_0 + \alpha\mathbb{P}_{\text{tail}}$ 下由**全方差定律** $\mathrm{Cov}(r) = \mathbb{E}[\mathrm{Cov}(r\mid Z)] + \mathrm{Cov}(\mathbb{E}[r\mid Z])$ 合并尾部条件方差与体制均值偏移项 $\alpha(1-\alpha)\mu_{m,\text{tail}}^2 B^{\text{tail}}(B^{\text{tail}})^\top$，得到增广尾部因子方差：

$$F^{\text{tail}}_{\text{exact}} = \max\!\Big(v_{\min},\; \mathbb{E}[r_m^2 \mid \mathcal{C}] - \alpha\,\mathbb{E}[r_m \mid \mathcal{C}]^2\Big), \qquad \Sigma_{\text{mix}} = D_{\text{aug}} + B_{\text{aug}} F_{\text{aug}} B_{\text{aug}}^\top \tag{3.12}$$

通过 Sherman–Morrison–Woodbury 恒等式在 $\mathcal{O}(Mk^2 + k^3)$ 复杂度内求逆。这里需区分两种矩阵更新：固定 $D$ 下的**加性秩一压力叠加** $\Sigma(\tau) = \Sigma_0 + \tau u u^\top$ 使精度对角元 $(\Sigma^{-1})_{ii}$ 单调减小；而在特质方差同步混合的**两体制凸组合**式 (3.12) 下，精度对角元满足多元共线性恒等式 $(\Sigma^{-1})_{ii} = \frac{1}{\sigma_i^2(1 - R_i^2)}$，并通过**负非对角交叉精度项** $(\Sigma^{-1})_{ij} < 0$ 提高高 $\beta^-$ 同向尾部资产组合的联合方差 $w^\top \Sigma_{\text{mix}} w$，同时保留 $\beta_i^{\text{tail}} < 0$ 资产的对冲权重。

---

## 4. 公式 PRD 矩阵与认知二元分类：零和守恒与原对偶风险视角

`src/domain/formula-research/formulaPrdCatalog.js` 将 8 个核心算子组织为响应盘口状态的 **Formula PRD 目录**。为避免将统计估计器的视角切换与双边零和现金流结算混为一谈，系统将 `surfacePolarity`（`+1 ↔ -1`）划分为两类：

- **Class I · 双边零和现金流 / 吸收概率守恒（Bilateral Zero-Sum Conservation）**：存在明确结算对手方或吸收边界，买方与卖方（或止盈壁与止损壁）在同一物理账本或概率测度下满足守恒关系（如 $-\Delta V_{\text{exact}} + \Delta V_{\text{exact}} = 0$，$u(P) + (1 - u(P)) \equiv 1$）；
- **Class II · 统计估计器原对偶风险决策视角（Statistical Estimator Primal–Dual Perspectives）**：随机行情本身并非签署双边合约的结算对手；翻转 `surfacePolarity` 对应在**原问题收益捕获视角**与**对偶风控审计 / 逆向风险视角**之间切换目标极性。

| PRD 算子 (`formulaId`)                                                      | 认知类别                      | 背景问题与禁用条件                                                                           | 主体 (Subject) vs 对手方 / 风险源 (Object)    | 可切换视角与曲面极性 (`surfacePolarity`)                                         |
| :-------------------------------------------------------------------------- | :---------------------------- | :------------------------------------------------------------------------------------------- | :-------------------------------------------- | :------------------------------------------------------------------------------- |
| **`invariant-market-state`**<br/>左截断无关态与 $k^*_w\,\sigma_{\text{YZ}}$ | **Class II**<br/>统计原对偶   | 消除 `sqrt(t+1)` 截断漂移与成交量/时间权重混用；零量停盘禁用高杠杆                           | 量价状态估计器 vs 盘口微结构与跳空噪声        | `mean-reverter` (`+1`) / `range-risk-auditor` (`0`) / `momentum-chaser` (`-1`)   |
| **`exponential-delta-bands`**<br/>指数价格带与 Möbius 对合                  | **Class I**<br/>双边期权对偶  | 消除 Padé 在 $\omega \ge 1$ 发散；区分备兑 $(1-d)$ 与倒数 $\mathcal{I}_{r_T}(d)$；禁 $z < 1$ | 指数波动带定价方 vs 区间突破买权 Taker        | `long-band-maker` (`+1`) / `short-dual-mirror` (`-1`) / `vol-arbitrageur` (`0`)  |
| **`exact-convexity-bleed`**<br/>$C^1$ 零局部时 Bregman 与 $\Psi(\eta)$      | **Class I**<br/>双边凸性守恒  | 替换局部泰勒近似与大 $\eta$ 相减相消；破界单边行情禁用死区免疫假设                           | Short Gamma 被动做市 vs Long Gamma 跳跃套利方 | `maker-short-gamma` (`+1`) / `taker-long-gamma` (`-1`) / `risk-liquidator` (`0`) |
| **`orthogonal-mean-reversion`**<br/>Stambaugh–Kendall 正交 $\kappa_P$       | **Class II**<br/>体制判别对偶 | 识别慢速下跌中移动锚顺向漂移造成的表观回归；`anchorCollapseDetected` 阻断抄底                | 均值回归策略 vs 单边趋势与锚点下移体制        | `mr-trader` (`+1`) / `trend-predator` (`-1`)                                     |
| **`ou-barrier-passage`**<br/>对数坐标 Bernoulli 双吸收壁                    | **Class I**<br/>吸收概率守恒  | 修正算术网格非对称误差并统一周期与止损壁；满足 $u + (1-u) \equiv 1$                          | 双壁路径持仓方 vs 止盈/止损吸收壁流动性       | `long-dip-buyer` (`+1`) / `short-top-seller` (`-1`) / `risk-liquidator` (`0`)    |
| **`conditional-ladder-weights`**<br/>$(2d+1)$ 嵌套停时圆锥 KKT              | **Class II**<br/>执行博弈对偶 | 替换固定 `[0.25,0.35,0.40]` 与对角独立假设；全档 $e_j \le 0$ 时阻断挂单                      | 圆锥 KKT 限价挂单方 vs 单边穿透逆向选择流     | `conditional-maker` (`+1`) / `toxic-flow-attacker` (`-1`)                        |
| **`dual-physical-ledger`**<br/>双结算账本隔离                               | **Class I**<br/>物理账本守恒  | 禁止中心化永续合约计入链上 AMM 池费；`cex-perp-mm` 禁用 `lpFeeTier`                          | 做市/对冲账户 vs 永续费率对手/链上套利方      | `cex-perp-mm` (`+1`) / `onchain-v3-hedged` (`-1`)                                |
| **`tail-aware-woodbury`**<br/>全方差混合下尾 Woodbury                       | **Class II**<br/>组合精度对偶 | 计入两体制均值偏移 $F^{\text{tail}}_{\text{exact}}$；抑制尾部高 $\beta^-$ 共线资产集中度     | 组合风险预算分配器 vs 尾部高共线下跌资产组    | `portfolio-allocator` (`+1`) / `crash-stress-auditor` (`-1`)                     |

---

## 5. 三维公式曲面视图 (`?view=formula-studio`)

为保持主交易工作台简洁，算子几何与参数曲面拆分为按需懒加载路由 `?view=formula-studio`。渲染层基于 **`Three.js` WebGL2**（位于 `src/infrastructure/webgl/`，打包为独立 chunk `vendor-three`，首屏不加载，`src/domain/` 不依赖 `three`）构建由实时行情与游标驱动的三维公式曲面视图：

- **渲染与资源释放**：`THREE.WebGLRenderer` 适配设备像素比 DPR，组件卸载时释放 `Geometry / Material / Renderer` 显存资源（非 WebGL 环境提供降级提示）；支持阻尼 `OrbitControls`、透视/正交相机切换、GPU `THREE.Raycaster` 网格拾取（在 `.fs-telemetry` 显示 `(P, H, V / Bleed)`），以及坐标网格与刻度标签。
- **三组实盘数据驱动视图**：
  1. **`spacetime-surface`（时空 K 线与指数 `GetDelta` 曲面）**：`InstancedMesh` K 线叠加 Bregman 损耗与 $\Psi(\eta)$ 死区曲面、价格带边界，以及按圆锥 KKT 权重 $w_j^*$ 映射厚度的 $\sqrt{P}$ 双向挂单层；
  2. **`v1-vs-v2-fork`（新旧算子边界对比视图）**：同屏对比移动锚表观回归与 Stambaugh–Kendall 正交修正、Padé 与指数对比（$\omega \ge 1$ 发散与 $e^{4\omega}$ 光滑延伸），以及固定 `[0.25, 0.35, 0.40]` 权重与 $(2d+1)$ 态圆锥 KKT 权重；
  3. **`ou-barrier-wave`（对数坐标 OU 双吸收壁概率演化）**：展示概率密度在对数均值回归漂移与 $\sigma_{\text{YZ}}$ 常扩散驱动下向止盈/止损吸收壁演化的过程，并随 Formula PRD 的 `surfacePolarity`（`+1 ↔ -1`）同步翻转曲面极性。

---

## 6. 纯前端分层架构与自动化验证门禁

仓库采用 DDD / MVVM / CQRS 单向数据流分层，移除无生产调用的旧版指标与兼容包装层，通过静态构建生成 `dist/` 并执行八项自动化验证门禁：

```mermaid
flowchart LR
    subgraph Infra["Infrastructure (外部适配与渲染)"]
        B["binancePublicClient / public/data/*.csv"]
        V["@luxalgo/vela/plugin 单例图层 + HQChart"]
        W["Three.js WebGL2 (vendor-three 懒加载)"]
    end

    subgraph Domain["src/domain/ (零外部依赖纯数学内核)"]
        MD["market-data/<br/>invariantMarketState (N_eff) · yangZhangVol (k*_w) · tdpy"]
        FM["formulas/<br/>exponentialDeltaBands (Möbius) · exactConvexityBleed (Ψ)<br/>orthogonalMR (Stambaugh) · ouBarrierPassage · tailWoodbury"]
        SP["strategy-planning/ & formula-research/<br/>ladderConicKktSolver · conditionalLadderOptimizer<br/>dualPhysicalLedger · formulaPrdCatalog"]
        MD --> FM --> SP
    end

    subgraph App["Pinia & Vue Components (MVVM / CQRS)"]
        ST["useLabStore (统一单向状态源与显式 Action)"]
        UI["紧凑工作台 TopBar / VelaChart / ChartStrategyBar / RotationDialog"]
        FS["?view=formula-studio (三维公式曲面视图 + PRD 视角切换)"]
        PP["/paper/index.html ⇄ /paper/mathfin.html"]
        ST --> UI
        ST --> FS
    end

    B --> ST
    ST --> Domain
    UI --> V
    FS --> W
```

| 验证门禁与测试套件                    | 覆盖的数学性质与架构约束                                                                                                                                                                                                                                            | 容差 / 判定标准                    |
| :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------- |
| `pnpm run check:domain-boundary`      | `src/domain/` 零 `vue/pinia/three/fetch/DOM` 依赖；`market-data/` 零反向引用                                                                                                                                                                                        | `0` 违规（`LEGACY_ALLOWLIST = 0`） |
| `pnpm run check:cqrs` & `check:size`  | 组件层禁止 `v-model` 直接修改 Store；单文件源码警告线 $450$ 行、上限 $500$ 行                                                                                                                                                                                       | `0` 违规 / $> 500$ 行阻断          |
| `v21ExactProofsVerification.test.js`  | $k^*_w$ 等权退化与流式等价 ($<10^{-13}$)；Möbius 对合 $\mathcal{I}_r(\mathcal{I}_r(d))=d$ ($<10^{-14}$)；Laplace CF $\Psi(\eta)$；Stambaugh–Kendall 无噪/静态极限；$G=16$ 双鞅与倒数镜像 ($<10^{-14}$)；强马尔可夫尺度与圆锥 KKT ($<10^{-13}$)；全方差混合 Woodbury | 7 组数学性质测试通过               |
| `v2FirstPrinciplesInvariants.test.js` | 左截断 `500` vs `3,000` bar ($< 10^{-6}$)；指数 `GetDelta` 逆映射闭合 ($< 10^{-11}$)；移动锚表观回归拦截；双结算账本隔离；策略多空镜像对称                                                                                                                          | 全部代数不变量通过                 |
| `pnpm run verify:pine`                | 历史兼容模式 `adaptive-prefix` / `pade-legacy` 与 `bl-esw-pinbar-market-lab.pine` 跨语言数值对拍                                                                                                                                                                    | `30/30` 相对误差 $< 10^{-10}$      |
| `pnpm run audit:formulas` & `build`   | Python 独立脚本复核核心算子；ESLint 检查；独立 `vendor-three` 与 `/paper/*.html` 静态产物构建                                                                                                                                                                       | 零报错通过                         |

---

## 7. 小结（Summary）

本文档梳理了 Market Lab 从早期近似算子迁移至 v2.1 精确算子的工程原因与数学实现：`turnover-ewma-invariant` 与迹最小方差 $k^*_w$ Yang–Zhang 波动率分离了成交量成本锚与时间波动率权重并消除样本起点敏感性；指数型 `GetDelta`、Möbius 对合与无相消连分式 $\Psi(\eta)$ 解决了高波动区间奇点、计价物倒数对偶混淆与大费波比浮点相消；二元 Stambaugh–Kendall 正交分解与对数坐标 Bernoulli OU 求解器消除了移动锚顺向漂移偏误与粗网格非对称离散误差；$(2d+1)$ 态嵌套停时圆锥 KKT 规划显式纳入多档挂单共损相关性；双结算账本与全方差混合下尾 Woodbury 则保证单品种成本核算与多品种尾部风险分配的一致性，同时将微观结构经验参数明确限定在可替换的本构校准层内。

---

## 附录 A：核心算子代数与数值引理证明

### 引理 A.1（左截断指数遗忘上界与高斯二次型迹最优 $k^*_w$）

(i) 设有效历史成交量满足 $0 < \underline{v} \le V_t \le \overline{v} < \infty$，典型价格 $\tilde{P}_t \in [\underline{P}, \overline{P}]$。由递推式 (3.1) 线性分解 $S_{WP}^{\text{full}}(T) = \beta^L S_{WP}^{\text{full}}(T - L) + S_{WP}^{\text{trunc}}(T)$，全量与保留末尾 $L$ 根的截断锚点误差满足 $\big|A_T^{\text{full}} - A_T^{\text{trunc}}\big| \le (\overline{P} - \underline{P})\frac{\overline{v}}{\underline{v}}\frac{\beta^L}{1 - \beta^L} = \mathcal{O}(e^{-(\ln 2/h)L})$；当 $h = 16, L = 500$ 时 $\beta^L < 4 \times 10^{-10}$。  
(ii) 对归一化时间权重 $\sum w_i = 1$（$s_2 = \sum w_i^2, s_3 = \sum w_i^3$），无偏开收方差 $\sigma_{\text{OC},w}^2 = \frac{1}{1-s_2}\sum w_i(c_i - \bar{c}_w)^2 = c^\top Q c$（$Q = \frac{1}{1-s_2}(W - w w^\top)$，$W = \operatorname{diag}(w)$）满足 $\mathrm{tr}(Q^2) = \frac{s_2 - 2s_3 + s_2^2}{(1-s_2)^2}$。对独立同分布高斯 $c_i \sim \mathcal{N}(\mu_c, \sigma^2)$，$\mathrm{Var}(c^\top Q c) = 2\sigma^4\mathrm{tr}(Q^2)$；由布朗桥条件独立性与塔性质 $\mathrm{Cov}(\sigma_{\text{OC},w}^2, \sigma_{\text{RS},w}^2) = 0$，最小化 $k^2\mathrm{Var}(\sigma_{\text{OC},w}^2) + (1-k)^2 V_{\text{RS}}\sigma^4 s_2$ 唯一解得式 (3.3) 的 $k^*_w(s_2, s_3)$。$\blacksquare$

### 引理 A.2（对数坐标 Bernoulli 格式的 M-矩阵正性、双鞅节点外精确性与倒数镜像不变性）

在均匀对数网格 $y_i = \ln L + i\Delta y$（$1 \le i \le G-1$）上，因对任意实数 $z \in \mathbb{R}$ 有 $B(z) = \frac{z}{e^z - 1} > 0$，故 $\alpha_i, \gamma_i > 0$ 且 $\beta_i = \alpha_i + \gamma_i$；首末行严格对角占优且三对角图不可约，由 Taussky (1949) 定理知系统矩阵 $M$ 为严格非奇异 **M-矩阵**（$M^{-1} > 0$），无相消递推 $q_i \in (0, 1)$ 恒成立。当 $\kappa_P = 0$ 时常系数 Péclet 数 $z_i \equiv z$，方程 $-\alpha u_{i-1} + (\alpha+\gamma)u_i - \gamma u_{i+1} = 0$ 的特征根为 $1$ 与 $\alpha/\gamma = B(z)/B(-z) = e^{-z}$，通解 $u_i = c_1 + c_2 e^{-i z}$ 结合局部尺度函数插值 $w_{\text{scale}} = \frac{e^{-z s}-1}{e^{-z}-1}$ 在任意粗网格 $G \ge 2$ 及非节点处精确还原解析尺度函数：对数鞅（$z=0$）给出 $\frac{\ln(P_0/S)}{\ln(T/S)}$，原价鞅（$\mu_A = -\frac{1}{2}\sigma_{\text{bar}}^2 \implies z = -\Delta y, e^{-i z} = P_i/L$）给出 $\frac{P_0 - S}{T - S}$。在倒数对合 $y \mapsto 2\ln P_0 - y,\; \mu_A \mapsto -\mu_A$ 下，$z_{G-i}^{\text{sell}} = -z_i^{\text{buy}} \iff \alpha_{G-i}^{\text{sell}} = \gamma_i^{\text{buy}}$，故 $u$ 与 $m$ 满足 $< 10^{-14}$ 镜像对称。$\blacksquare$

### 引理 A.3（计价物倒数 Möbius 对合、嵌套停时半正定圆锥 KKT 与全方差混合 Woodbury）

(i) 令 $[L', U'] = [P_0^2/(C_{\text{long}}r_T),\, P_0^2 r_T / C_{\text{long}}]$，则 $\sqrt{U'/L'} = r_T$ 且 $\sqrt{U'/P_0} = \frac{r_T}{d(r_T-1)+1}$，代入逆斜率公式得 $d_{\text{recip}} = \frac{\sqrt{U'/P_0}-1}{r_T-1} = \frac{1-d}{d(r_T-1)+1} = \mathcal{I}_{r_T}(d)$，复合验证 $\mathcal{I}_{r_T}(\mathcal{I}_{r_T}(d)) \equiv d$。  
(ii) 在 `buildNestedStoppingDistribution` 中，经单调性裁剪后 $\pi_0 = 1 - p_1 \ge 0$ 且壳层概率 $\pi_{r,+}, \pi_{r,-} \ge 0$ 之和恒为 $1$，故对任意向量 $v \in \mathbb{R}^d$，$v^\top \Sigma v = \sum_{s=0}^{2d} \pi_s \big(v^\top(X^{(s)} - e)\big)^2 \ge 0$；对 $\Sigma_{\text{reg}} \succ 0$，齐次夏普最大化在变换 $z = \theta w \ge 0$ 下等价于式 (3.11) 的严格凸二次规划。  
(iii) 对指示变量 $Z \sim \mathrm{Bernoulli}(\alpha)$（$Z=1$ 对应尾部压力帧 $\mathcal{C}$，$\mathbb{E}[r_m\mid Z=0]=0,\; \mathbb{E}[r_m\mid Z=1]=\mu_{m,\text{tail}}$），全方差公式给出因子贡献 $\alpha\mathrm{Var}(r_m\mid \mathcal{C})\beta_{\text{tail}}\beta_{\text{tail}}^\top + \alpha(1-\alpha)\mu_{m,\text{tail}}^2\beta_{\text{tail}}\beta_{\text{tail}}^\top = \alpha\big(\mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mu_{m,\text{tail}}^2\big)\beta_{\text{tail}}\beta_{\text{tail}}^\top$，证毕式 (3.12)。$\blacksquare$

---

## 附录 B：历史计算缺陷回归与形式化验证清单

以下五项记录于 `src/domain/__tests__/calculationBugRegressions.test.js` 的历史实现缺陷，与 `v21ExactProofsVerification.test.js` 及 `ladderConicKktSolver.js` 的 7 组数值不变量一同纳入持续集成回归测试：

1. **缺陷 B.1（止损边界方向夹取错误：`Math.min` vs `Math.max` 与 `Math.abs` 掩盖）**：早期将“多单最大止损幅度不超过 $12\%$”写为 `Math.min(candidateStop, entry * 0.88)`，导致 $-3\%$ 候选止损被放宽至 $-12\%$，且未能拦截 $-45\%$ 的异常远端止损；同时使用 `Math.abs(entry - stop)` 掩盖了多单止损高于入场价的方向倒挂。现固定多单使用 `Math.max`、空单使用 `Math.min`，方向倒挂直接标记为 `blocked`。
2. **缺陷 B.2（对冲腿损益符号反转：`hedgePnl`）**：早期符号方向写反导致空头对冲腿在账本中被计为同向多头敞口。现通过闭合恒等式 `value === lpPnl + hedgePnl + feeIncome` 强制校验。
3. **缺陷 B.3（空头简单收益率分母不对称）**：价格从 `100` 跌至 `80` 时，误用多头比率 `100/80 - 1 = +25%` 代替按初始保证金计价的 `(100 - 80)/100 = +20%`，导致空头方向更易通过 $6f_{\text{roundtrip}}$ 费率门槛。现简单收益率统一按入场名义本金归一，圆锥 KKT 挂单配权统一使用倒数对称对数收益 $|\ln(T/P_j)|$。
4. **缺陷 B.4（扣除双边手续费后的净收益率符号不一致）**：当毛利 `+0.3%` 扣除 `0.4%` 双边费用后净损益为负时，强制约束 `returnRate === pnl / investedCost`，避免净亏损记录显示正收益率。
5. **缺陷 B.5（全样本长度前视引用与近似算子回归）**：禁止算子读取全量数组长度 `rows.length`（统一走 `PREFIX_CAUSAL_PATH`），并通过 `v21ExactProofsVerification.test.js` 锁定成交量/时间权重分离、$(1-d)$ 与 Möbius $\mathcal{I}_{r_T}(d)$ 区分、大 $\eta$ 死区连分式无相消、Stambaugh–Kendall 无噪与静态极限、$G=16$ 双鞅及倒数镜像精度、圆锥 KKT 互补松弛残差与两体制全方差 Woodbury 精度。

---

## 参考文献（References）

1. **Taussky, O.** (1949), **Hurwicz, L.** (1950), & **Kendall, M. G.** (1954). Irreducible diagonally dominant matrices and finite-sample autocorrelation bias. _Amer. Math. Monthly / Cowles Commission / Biometrika_.
2. **Sherman, J., & Morrison, W. J.** (1950), **Woodbury, M. A.** (1950), **Kelly, J. L.** (1956), & **Tobin, J.** (1958). Modified matrix inversion, information rate, and conic separation toward risk. _Ann. Math. Statist. / Princeton Memo 42 / Bell Syst. Tech. J. / Rev. Econ. Stud._
3. **Girsanov, I. V.** (1960), **Welford, B. P.** (1962), **Kish, L.** (1965), **Neumaier, A.** (1974), & **West, D. H. D.** (1979). Measure transformation, effective sample size $N_{\text{eff}}$, and streaming weighted variance. _Theory Probab. Appl. / Technometrics / Wiley / ZAMM / CACM_.
4. **Bregman, L. M.** (1967), **Scharfetter, D. L., & Gummel, H. K.** (1969), & **Il'in, A. M.** (1969). Convex divergence and Bernoulli exponentially-fitted tridiagonal schemes. _USSR Comp. Math. / IEEE Trans. Electron Devices / Math. Notes_.
5. **Black, F., & Scholes, M.** (1973), **Merton, R. C.** (1973), & **Carr, P., & Madan, D.** (2001). Option pricing and static curvature replication. _J. Polit. Econ. / Bell J. Econ. / Quant. Finance_.
6. **Garman, M. B., & Klass, M. J.** (1980), **Rogers, L. C. G., & Satchell, S. E.** (1991), & **Yang, D., & Zhang, Q.** (2000). Drift-independent OHLC range and gap volatility estimation. _J. Business / Ann. Appl. Probab._
7. **Stambaugh, R. F.** (1999), **Revuz, D., & Yor, M.** (1999), **Embrechts, P., et al.** (2002), & **Protter, P. E.** (2005). Predictive regressions, Meyer–Itô–Tanaka local time, and tail dependence. _J. Financial Econ. / Springer / Cambridge Univ. Press_.
8. **Cont, R., Kukanov, A., & Stoikov, S.** (2014) & **Bouchaud, J.-P., et al.** (2018). Order book queue dynamics, penetration fills, and adverse selection. _J. Financial Econometrics / Cambridge Univ. Press_.
9. **Adams, H., et al.** (2021), **Milionis, J., Moallemi, C. C., & Roughgarden, T.** (2022, 2024), & **Lambert, G.** (2024). Uniswap v3 Core, Panoptic timescale-free perpetual option waves, and LVR.
10. **Cartea, Á., Drissi, F., & Monga, M.** (2025) & **Fukasawa, M., Maire, B., & Wunsch, M.** (2026). Impulse-control hysteresis and proportional arbitrage deadbands. _SIAM J. Financial Math. / Mathematical Finance_.
11. **Kim, S., & Hansen, P. R.** (2026), **Bieganowski, B., & Ślepaczuk, R.** (2026), & **Alman, J., et al.** (2026). Intraday settlement seasonality, funding-rate cascades, and $\omega \ge 9/4$ matrix multiplication bounds. _J. Financial Econometrics / FOCS_.
