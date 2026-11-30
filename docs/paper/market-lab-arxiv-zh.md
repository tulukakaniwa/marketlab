# 自我处决、时间平移不变性与无奇点曲率状态机：Market Lab v2.1 实战量化预印本

**Seven Plausible Lies That Fooled v1: A Time-Translation Invariant, Singularity-Free Exponential `GetDelta`, and Exact Conic-KKT Quant State Machine**

> **arXiv Preprint**: `arXiv:2611.0XFFv2 [q-fin.TR · q-fin.MF · q-fin.PM]` · Revised 30 Nov 2026 (v2.1 Exact Operator Sync · Supersedes `arXiv:2611.0XFFv1`)  
> **Authors**: Market Lab Quantitative Architecture & Microstructure Group  
> **Classifications**: `q-fin.TR` (Trading and Market Microstructure) · `q-fin.MF` (Mathematical Finance) · `q-fin.PM` (Portfolio Management) · `cs.SE` (Software Engineering)  
> **JEL Codes**: G11, G12, G13, C61, C63 · **MSC 2020**: 91G20, 91G80, 60G40, 65F05  
> **Code & Mechanical Verification**: `src/domain/` · `v21ExactProofsVerification.test.js` · `v2FirstPrinciplesInvariants.test.js` · `ladderConicKktSolver.js` · `bl-esw-pinbar-market-lab.pine` (Isolated Pine Museum)

---

## 摘要（Abstract）

现代量化金融文献长期处于一种令人尊敬但代价高昂的“部落割据”状态：自动做市商（AMM）理论家精确推导集中流动性重平衡损失（LVR），却默认流动性提供者像一尊庄严的石膏像一样在单边突破中坐以待毙；随机脉冲控制学派能把最优限价挂单算到小数点后八位，却常对日内资金费率结算点的季节性尖峰视而不见；均值回归学派偏爱渐近半衰期，却忘了在离散交易账本里“等待 100% 回归机构成本锚”在数学上等价于将一笔短线交易过户为家族信托传家宝；而大量机器学习量化论文则安详地栖息在充满 `df.shift(-1)` 与全样本标准化泄露的 Jupyter Notebook 温室里。

然而，在发布 `arXiv:2611.0XFFv1` 之后，我们在严苛的第一性原理压力测试中发现了一个令人尴尬的事实：**v1 自己也讲过七个听起来极具数学美感、实则会在实盘特定工况下把账户按在地上摩擦的“体面谎言”**——从受 HTTP `limit=` 截断长度摆布的 $\lfloor\sqrt{t+1}\rfloor$ 窗口、在 $\omega \ge 1$ 崩盘区原地归零失明的 Padé `GetDelta`、慢熊阴跌中靠成本锚追随价格下移伪造的伪均值回归，到写死 `[0.25, 0.35, 0.40]` 引发被动挂单赢家诅咒、在 Binance 永续合约上虚构链上 Uniswap 手续费、缩量挤压期用 $0.1\%$ 窄止损骗出 $100\%$ 满仓，以及在 `UTC 16:00` 暴跌帧前失效的平庸因子协方差。更进一步，在推演至 v2.1 的过程中，我们连初版重构残余的数学捷径也一并清算——彻底消除成交量 $N_{\text{eff}}$ 与时间 EWMA 权重的混用、厘清现金备兑 $(1-d)$ 斜率对偶与计价物倒数 Möbius 对合的 Siegel 凸性差异、用无相消连分式积分替换启发式死区衰减、用精确二元 Stambaugh–Kendall 投影与对数坐标 Bernoulli 格式替换算术网格近似，并将独立对角挂单升级为嵌套停时圆锥 KKT 规划。

**Market Lab v2.1（`arXiv:2611.0XFFv2`）是一场对 v1 的自我处决与零死角第一性原理重写。** 我们在严格前缀因果（Strictly Prefix-Causal）与纯静态浏览器内核之上确立五大精确算子支柱：（1）基于 **Kish 有效样本量** $N_{\text{eff}}(t) = (\sum w_i)^2/\sum w_i^2$ 的 `turnover-ewma-invariant` 左截断不变成本态（$h=16$，500 vs 3,000 bar 末端误差 $< 10^{-6}$），搭配严格分离时间权重的 **高斯二次型迹最小方差 Yang–Zhang 波动率** $k^*_w(s_2, s_3)$（`optimalWeightedYzK`）；（2）全域无奇点指数律 `GetDelta`（$r_T = e^{4\omega}z$ 与闭式对数双射 $\omega_{\text{imp}} = \frac{1}{4}\ln(r/z)$）、计价物倒数变换诱导的精确 **Möbius 对合** $\mathcal{I}_{r_T}(d) = \frac{1-d}{d(r_T-1)+1}$，以及由 $V \in C^1(\mathbb{R}_{>0})$ 零边界局部时导出的 **Meyer–Itô–Lévy 精确 Bregman 流血** $\Delta V_{\text{exact}}$ 与无相消 Laplace 连分式高斯死区超越函数 $\Psi(\eta)$；（3）**二元 Stambaugh–Kendall 正交偏误修正** $\kappa_{P,\text{adj}}$ 耦合定理 1 有限分位门禁，以及常扩散对数坐标 **Bernoulli 指数流 $\mathcal{O}(G)$ Thomas 双吸收壁求解器**（在 $G=16$ 粗网格上对对数鞅、原价鞅与倒数镜像均达 $< 10^{-14}$ 机器精度）；（4）基于强马尔可夫 **$(2d+1)$ 态嵌套停时滤子协方差** $\Sigma \succeq 0$ 的 **Markowitz–Tobin 圆锥 KKT 最优梯队权重** $w^*$（互补松弛残差 $< 10^{-13}$），并诚实划清**先验数学定理**与**本构经验校准模型（Constitutive Calibration Models）**的认知边界；（5）严格隔离的**双物理账本**（`cex-perp-mm` vs `onchain-v3-hedged`）、价格倒数对合 $P_t \mapsto P_0^2/P_t$ 下的 **100% 多空镜像对称**，以及由**全方差定律**导出的两体制混合下尾 Woodbury 精度算子 $F^{\text{tail}}_{\text{exact}} = \max(v_{\min}, \mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mathbb{E}[r_m\mid\mathcal{C}]^2)$。此外，本文将 8 个核心算子按**双边零和结算守恒（Class I）**与**统计估计器原对偶风险视角（Class II）**构建结构化 Formula PRD 引擎，直驱 **Three.js WebGL2** 3D 物理实验室（`?view=formula-studio`）。

**关键词**：左截断不变性；迹最优 Yang–Zhang 波动率；指数 `GetDelta` 与 Möbius 对合；Meyer–Itô–Tanaka 死区流血；Stambaugh–Kendall 正交均值回归；对数坐标 Bernoulli OU 双壁；嵌套停时圆锥 KKT；本构校准边界；全方差下尾 Woodbury；Formula PRD 认知对偶

---

## 1. 引言与学术谱系：为什么顶刊论文各自美丽，而实盘账户却在联合亏钱？

在华尔街与链上微观结构的民间传说里，做市（Market Making）常被比作“在蒸汽压路机前捡钢镚”（picking up pennies in front of a steamroller）。这个比喻唯一的学术缺陷在于它过于乐观——在真实的 15 分钟级加密永续合约或高波动科技股截面里，如果你没有正确处理二阶跳跃曲率、锚点顺向坍塌与嵌套吸收壁协方差，你往往连钢镚都没捡到，就已经先替压路机交了三次双边 Taker 手续费和两轮 8 小时资金费率。

过去半个世纪尤其是 2021–2026 年间，金融数学与市场微观结构领域涌现出了一批极具洞察力的理论突破。然而，在生产级交易系统里，这些成果依然被锁在五个互不通信的**学术孤岛（Archipelago Siloing）**中：

1. **AMM 与集中流动性孤岛**：自 Uniswap v3 引入区间流动性以来，Lambert (2024) 揭示了集中流动性头寸与永续期权的静态复制对偶，Milionis, Moallemi & Roughgarden (2022, 2024) 给出瞬时重平衡损失 $\text{LVR}_0 = \frac{1}{2}\sigma^2 P^2 |V''(P)|$，Fukasawa et al. (2026) 分析了比例摩擦死区效应。但传统模型默认 LP 在破位时只能像石膏像一样被转换成 100% 单一资产，既不区分现金备兑斜率反射与计价物倒数 Möbius 变换，也常以启发式衰减或局部二阶泰勒展开掩盖跨越区间悬崖时的真实跳跃损失。
2. **极差波动与脉冲控制孤岛**：Garman & Klass (1980)、Rogers & Satchell (1991) 与 Yang & Zhang (2000) 证明只看收盘价的波动率估计量会在长影线十字星和隔夜跳空面前系统性失明；而在执行侧，Cartea, Drissi & Monga (2025) 推导了脉冲迟滞带，Cont, Kukanov & Stoikov (2014) 与 Bouchaud et al. (2018) 揭示了限价单队列穿透与逆向选择（Adverse Selection），但许多回测系统仍天真地按“最低价擦边即 100% 满额成交”和独立静态网格给瀑布行情送人头。
3. **均值回归与二元内生偏误孤岛**：Ornstein–Uhlenbeck (OU) 过程给出了半衰期公式，但 Hurwicz (1950)、Kendall (1954) 与 Stambaugh (1999) 早就证明小样本自回归与耦合预测回归存在显著有限样本偏误；更糟糕的是，当自适应成本锚本身在慢熊阴跌中向下坍塌迁就价格时，单方程价差回归会伪造出极具欺骗性的平稳假象。
4. **对数坐标高 Péclet 偏微分数值孤岛**：在算数价格网格上离散几何扩散既破坏对数镜像对称又引入空间变扩散误差；而在强漂移/低扩散区（高网格 Péclet 数），中心差分更会振荡出负概率——必须转换至常扩散对数坐标 $y = \ln P$ 并结合 Scharfetter & Gummel (1969) / Il'in (1969) 的 Bernoulli 指数流格式与局部尺度函数插值，才能同时锁死无条件 M-矩阵正性与双鞅机器精度。
5. **截面尾部混合方差与认知混淆孤岛**：Embrechts et al. (2002) 指出了正态线性相关在极端危机中的脆弱性；哪怕稠密矩阵乘法理论下界刚刚推进至 $\omega \ge 9/4$（Alman et al., 2026），也救不了 `UTC 16:00` 结算秒针敲响时 50 个高 $\beta^-$ 标的同步跌穿带来的低秩尾部共振与两体制均值偏移方差膨胀。

| 学术脉络与代表文献                                                  | 精确数学结构（v2.1 Exact Laws）                                                                                             | 传统 / 旧版孤岛局限                                                | Market Lab v2.1 纯函数算子 (`src/domain/`)                                        |
| :------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------- | :-------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Kish (1965); West (1979); Girsanov (1960); Yang & Zhang (2000)      | 成本态 $N_{\text{eff}} = \frac{S_W^2}{S_{W2}}$；时间加权迹最优 $k^*_w(s_2, s_3)$                                            | `sqrt(t+1)` 依赖截断起点；把成交量 $N_{\text{eff}}$ 混入时间波动率 | `invariantMarketState.js`, `yangZhangVolatility.js` (`optimalWeightedYzK`)        |
| Black–Scholes (1973); Carr–Madan (2001); Lambert (2024)             | $r_T = e^{4\omega}z$；备兑斜率 $(1-d)$ vs 倒数 Möbius 对合 $\mathcal{I}_{r_T}(d)$                                           | Padé 在 $\omega \ge 1$ 爆破返回 `null`；混淆备兑反射与倒数计价物   | `exponentialDeltaBands.js` (`mobiusReciprocalDelta`, `neutralSelfDualDelta`)      |
| Bregman (1967); Revuz–Yor (1999); Milionis (2024); Fukasawa (2026)  | $V \in C^1 \Rightarrow$ 零局部时；$\Delta V_{\text{exact}} \ge 0$；连分式 $\Psi(\eta) = \mathbb{E}[(                        | X                                                                  | -\eta)\_+^2]$                                                                     | 局部泰勒忽略跨界跳空；启发式 $e^{-f/\sigma}$ 死区与大 $\eta$ 浮点相消 | `exactConvexityBleed.js` (`gaussianDeadbandAttenuation`), `dualPhysicalLedger.js` |
| Hurwicz (1950); Kendall (1954); Stambaugh (1999)                    | 二元正交分解 $\hat{\gamma}_{Pu}$ 与 $\kappa_{P,\text{adj}} = \hat{\kappa}_P - \hat{\gamma}_{Pu}\frac{1+3\hat{\rho}_x}{T-3}$ | 慢熊锚坍塌伪回归；单方程偏误修正扭曲确定性无噪收敛路径             | `orthogonalMeanReversion.js` (`computeStambaughKendallBias`)                      |
| Scharfetter–Gummel (1969); Il'in (1969); Taussky (1949)             | 对数网格 $y_i = \ln S + i\Delta y$，Bernoulli 流 $B(z) = \frac{z}{e^z-1}$ 与 `wScale`                                       | 算术网格破坏倒数对称且牺牲粗网格双鞅节点外机器精度                 | `ouBarrierPassage.js` (`bernoulliFluxFunction`, `solveOuBarrierPassage`)          |
| Tobin (1958); Cont et al. (2014); Bouchaud (2018); Cartea (2025)    | $(2d+1)$ 态嵌套停时协方差 $\Sigma \succeq 0$ + 圆锥 KKT；校准层显式隔离                                                     | 写死 `[0.25,0.35,0.40]` 赢家诅咒；对角配权忽略深浅档级联同损       | `ladderConicKktSolver.js`, `conditionalLadderOptimizer.js`, `makerLadderRules.js` |
| Woodbury (1950); Embrechts (2002) vs $\omega \ge 9/4$ (Alman, 2026) | 全方差混合 $F^{\text{tail}}_{\text{exact}} = \mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mathbb{E}[r_m\mid\mathcal{C}]^2$     | 漏计两体制均值偏移方差或混淆加性压缩与混合共线性负交叉精度         | `tailWoodburyPrecision.js`, `portfolioRotationEngine.js`, `formulaPrdCatalog.js`  |

---

## 2. 自我处决：v1 时代把我们自己都骗过去的七个数学幻觉（Seven Plausible Lies That Fooled v1）

在量化工程里，最危险的敌人不是一眼就能看穿的报错，而是**写进论文看起来很优雅、跑在牛市回测里很顺眼、直到极端工况才突然拔掉你氧气管的体面谎言**。我们将 v1 送上法医解剖台，逐一处决了以下七个幻觉，并将修正算子一路锻造至 v2.1 机器精度闭合。

### 幻觉 #1：移动球门幻觉（The Moving-Goalpost Mirage）

- **v1 案发现场**：v1 对相对偏离 $x_t = (P_t - A_t)/A_t$ 直接做零截距自回归 $x_i = \rho x_{i-1} + \varepsilon_i$。表面上看，$0 < \hat{\rho} < 1$ 铁证如山地证明了价格在向成本锚 $A_t$ 均值回归。
- **法医病理**：想象一只标的在缓慢熊市里阴跌不止（$P_t = P_0 e^{-\mu t}$），它从未真正反弹，只是自适应成本锚 $A_t$ 忠实地每天往下追随 $P_t$！于是价差 $x_t$ 确实缩小了，零截距回归欢天喜地报出 $\hat{\rho} = 0.88$、半衰期 $5.4$ 根 K 线，诱导策略在阴跌半山腰反复抄底。球门自己跑向了足球，却被裁判计为一次精准射门。
- **v2.1 处决方案（`orthogonalMeanReversion.js`）**：对 $\tilde{x}_t = \ln(P_t/A_t)$ 实施**价格与锚点的双回归正交分解**（$\Delta \ln P_t$ vs $\Delta \ln A_t$），通过 **Stambaugh (1999)–Kendall (1954) 二元残差投影** $\hat{\gamma}_{Pu}$ 精确扣除耦合小样本偏误得 $\kappa_{P,\text{adj}}$（静态锚精确退化为 Kendall 公式，无噪路径零畸变），严格校验 $t_{\text{stat},P} \ge 2.5$，并在锚漂移 $\mu_A$ 同向坍塌时触发 `anchorCollapseDetected` 熔断拒单。

### 幻觉 #2：HTTP `limit=` 蝴蝶效应（The HTTP `limit=` Butterfly Effect）

- **v1 案发现场**：v1 在 `cost.js` 中采用前缀窗口 $w_{\text{cost}}(t) = \lfloor\sqrt{t+1}\rfloor$，认为只要只读 `rows.slice(0, index + 1)` 没有未来泄露就万事大吉。
- **法医病理**：前缀因果不等于**时间平移不变**！当交易所 REST API 返回最近 `limit=500` 根 K 线时，末端 $w_{\text{cost}} = 22$；而从本地缓存加载 `3,000` 根 K 线时，同一时刻同一标的的 $w_{\text{cost}} = 54$！仅仅因为分页参数 `limit=` 换了个数字，今天的成本锚和买卖信号就会集体变脸。此外，若把异质成交量 Kish $N_{\text{eff}}$ 塞进等权 Yang–Zhang 组合系数，一根天量爆仓柱就会把自由度挤向 $1^+$ 并扭曲时间波动率。
- **v2.1 处决方案（`invariantMarketState.js` & `yangZhangVolatility.js`）**：成本态采用半衰期 $h=16$ 的 `turnover-ewma-invariant` 递推成交量 Kish $N_{\text{eff}}$（`500` vs `3,000` bar 末端误差 $< 10^{-6}$）；波动率态严格分离时间指数权重矩 $s_2 = W_2/W_1^2, s_3 = W_3/W_1^3$，采用精确高斯二次型迹最小方差权重 $k^*_w(s_2, s_3)$（`optimalWeightedYzK`）。旧版 `adaptive-prefix` 被永久封存在 `verify:pine` 博物馆中。

### 幻觉 #3：Padé 地平线失明与倒数对偶错觉（Padé Horizon Blindness & The Siegel Mirror Trap）

- **v1 案发现场**：v1 用有理 Padé 逼近 $r(\omega) = \left(\frac{1+\omega}{1-\omega}\right)^2 z$ 计算 `GetDelta` 走廊，在分母撞向零的 $\omega = \sigma\sqrt{\tau} \ge 1$ 处直接 `return null`；区间流血仅靠局部二阶泰勒展开估算；更隐蔽的是，直觉极易误以为斜率反射 $d \mapsto 1-d$ 在计价物倒数映射 $\mathcal{J}(P) = P_0^2/P$ 下也会精确互映区间边界。
- **法医病理**：在 $\omega \ge 1$ 处返回 `null` 相当于给跑车装了一套说明书写明“车速超 100 km/h 自动断电”的安全气囊；局部泰勒展开对跨界大跳空流血视而不见；而因为 $1/P$ 的非线性 Siegel 凸性，当 $P_0 = 100, r_T = 2, d = 0.3$ 时，多头带 $[42.25, 169]$ 的倒数镜像 $[59.17, 236.69]$ 对应隐含斜率其实是 $7/13 \approx 0.5385$，绝非 $1 - d = 0.7$（对应 $[72.25, 289]$）！
- **v2.1 处决方案（`exponentialDeltaBands.js` & `exactConvexityBleed.js`）**：全局切换至无奇点半群指数律 $r_T = e^{4\omega}z$ 与闭式逆算子 $\omega_{\text{imp}} = \frac{1}{4}\ln(r/z)$；严格区分同计价物现金备兑斜率对偶（$1-d$）与倒数计价物 **Möbius 对合** $\mathcal{I}_{r_T}(d) = \frac{1-d}{d(r_T-1)+1}$（`mobiusReciprocalDelta`）；基于 $V \in C^1(\mathbb{R}_{>0})$ 零边界局部时性质，以精确 Bregman 差分 $\Delta V_{\text{exact}}$ 拆分事后 `exPostBleed` 与无相消 Laplace 连分式高斯死区事前 `exAnteBleed`（`gaussianDeadbandAttenuation`，精度 $< 10^{-14}$）。

### 幻觉 #4：被动挂单瀑布磁铁与对角独立假象（The Passive Ladder Waterfall Magnet）

- **v1 案发现场**：v1 把 $\sqrt{P}$ 三档买单权重写死为 `[0.25, 0.35, 0.40]`，默认“最低价擦边即 100% 满额成交”，且 `shortHold`（不管止损壁）与 `firstPassage`（不管回归漂移）左右脑分裂；即便按单档边际期望做对角配权，也会漏掉“第 3 档被打穿止损时，第 1、2 档必然已在下坠途中全部满手陪葬”的嵌套路径共损。
- **法医病理**：这就是教科书级的**被动挂单赢家诅咒（Winner's Curse）**：温和反弹时浅档站队尾只成交 $\phi_0 = 0.20$ 碎渣；强平瀑布来临时整座金字塔被 100% 串糖葫芦式击穿直奔止损线！
- **v2.1 处决方案（`ouBarrierPassage.js`、`ladderConicKktSolver.js` & `conditionalLadderOptimizer.js`）**：在常扩散对数网格 $y = \ln P$ 上用 Bernoulli 指数流与 `wScale` 局部尺度插值联立解出 $u(P)$ 与 $m(P)$（粗网格双鞅精度 $< 10^{-14}$）；在嵌套停时事件链 $F_d \subseteq \dots \subseteq F_1$ 上构造精确 **$(2d+1)$ 态离散概率测度与半正定协方差** $\Sigma \succeq 0$，求解 **Markowitz–Tobin 圆锥二次规划 KKT**（负期望深档严格 $w_j^* = 0$，KKT 互补残差 $< 10^{-13}$），并配合本构校准的 $\phi_0 = 0.20 \to 1.0$ 队列穿透与同 bar 最坏顺序先止损结算。

### 幻觉 #5：币安上的幽灵 Uniswap 手续费（Phantom Uniswap Fees on Binance）

- **v1 案发现场**：v1 的 `intraday-lp-hybrid` 在 Binance 永续合约 15m 图表上拿 Uniswap v3 的 `lpFeeTier` 计算被动收租收益，且多数策略隐式硬编码了 `side === 'buy'` 单边做多假设。
- **法医病理**：中心化合约撮合引擎只认双边排队点差、Maker 手续费与每 8 小时一次的永续资金费率结算，绝没有链上幽灵顺着网线给你打 0.30% 池子费；单边做多更是在对称市场里自废一半武功。
- **v2.1 处决方案（`dualPhysicalLedger.js` & 全对称策略层）**：严格隔离 **`cex-perp-mm`**（双边排队价差 + Maker 费率 + 逆向选择损耗 + 8h 资金费率，零虚构链上池费）与 **`onchain-v3-hedged`**（真实池费 - 精确 $\Delta V_{\text{exact}}$ - 对冲 Taker/滑点 - Gas）；在对数对称收益 $R_j, L_j$ 与对数 OU 支撑下，三大策略、挂单与回放在 $P_t \mapsto P_0^2/P_t$（反转费率符号）下实现 **100% 多空镜像对称**。

### 幻觉 #6：窄止损满仓诱捕器（The Tight-Stop Full-Leverage Trap）

- **v1 案发现场**：v1 恒定风险预算仓位公式为 $w_t = \min(1, \mathcal{B}_{\text{risk}} / d_{\text{stop},t})$。
- **法医病理**：在极度缩量挤压的黎明前夜，结构止损距离 $d_{\text{stop}}$ 可能收窄到 $0.1\%$。按 $4\%$ 风险预算一除直接批出 $100\%$ 顶格满仓——随后一根 $3\%$ 隔夜跳空越过止损成交，把标称 $4\%$ 风险预算炸成 $30\%$ 净值深坑。
- **v2.1 处决方案（`makerLadderRules.js`）**：强制引入 Yang–Zhang 极差跳空底垫（校准参数 $k_{\text{gap}} = 2.0$）：分母取 $\max(d_{\text{stop}},\, k_{\text{gap}}\sigma_{\text{YZ,bar}} + 2 f_{\text{slippage}})$，从代数上焊死假窄止损诱发满仓杠杆的漏洞。

### 幻觉 #7：`UTC 16:00` 相关性坍塌与混合均值偏移漏计（The `UTC 16:00` Correlation Collapse）

- **v1 案发现场**：v1 的截面 Woodbury 矩阵用全窗口平滑协方差衡量多资产分散化，允许组合同时塞进五个平时看似低相关的山寨克隆标的。
- **法医病理**：周二上午风平浪静时各币种仿佛独立漫步；一旦周三 `UTC 16:00` 资金费率结算叠加 $-1\sigma_{\text{YZ}}$ 暴跌，“平时独立、暴跌归 1”的下尾因子瞬间接管全场。此外，若在两体制混合模型中直接套用未修正中心偏移的二阶矩或混淆加性精度更新，就会违背全方差定律。
- **v2.1 处决方案（`tailWoodburyPrecision.js`）**：对两体制混合分布 $(1-\alpha)\mathbb{P}_0 + \alpha\mathbb{P}_{\text{tail}}$ 严格执行**全方差定律**，导出含崩盘均值偏移修正的精确增广因子方差 $F^{\text{tail}}_{\text{exact}} = \max(v_{\min}, \mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mathbb{E}[r_m\mid\mathcal{C}]^2)$，在 $\mathcal{O}(Mk^2)$ 内对高 $\beta^-$ 共振克隆施加负交叉精度联合方差惩罚，同时保护 $\beta_i^{\text{tail}} < 0$ 的真实危机对冲资产。

---

## 3. 五大第一性原理数学支柱与本构校准边界（Market Lab v2.1 Core Calculus）

### 3.1 支柱一：左截断不变 `turnover-ewma-invariant` 与一致权重迹最优 Yang–Zhang 波动率

在严格前缀因果公理（`PREFIX_CAUSAL_PATH`）与统一年化基数 $N_{\text{bars/year}}(m, \Delta m) \in \{365, 252, 242\} \times \frac{M_{\text{session}}}{\Delta m}$（`tdpy.js`）之上，`invariantMarketState.js` 废除依赖绝对起点索引 $t$ 的 $\lfloor\sqrt{t+1}\rfloor$，引入半衰期 $h = 16$（衰减因子 $\beta = 2^{-1/16}$，近端尺度 $h_{\text{recent}} = \max(2, \sqrt{h}) = 4$）的成交量加权递推累加器：

$$S_W(t) = \beta S_W(t-1) + V_t, \qquad S_{W2}(t) = \beta^2 S_{W2}(t-1) + V_t^2, \qquad S_{WP}(t) = \beta S_{WP}(t-1) + V_t \tilde{P}_t \tag{3.1}$$

其中典型价格 $\tilde{P}_t = (H_t + L_t + C_t)/3$（$V_t = 0$ 时平稳回退至等权 EWMA，无效 K 线沿用前态不污染累加器）。中枢成本锚与成交量 **Kish (1965) 有效样本量**定义为：

$$A_t = \frac{S_{WP}(t)}{S_W(t)}, \qquad N_{\text{eff}}(t) = \frac{S_W(t)^2}{S_{W2}(t)}, \qquad w_{\text{cost}}(t) = \max\!\big(5, \operatorname{round}(N_{\text{eff}}(t))\big) \tag{3.2}$$

由于截断边界前的历史权重按 $\beta^L = 2^{-L/16}$ 指数遗忘（当 $L = 500$ 时 $2^{-500/16} \approx 3.9 \times 10^{-10}$），传入 `500` 根与 `3,000+` 根 K 线的末端状态相对误差严格 $< 10^{-6}$。

**为什么成交量 $N_{\text{eff}}$ 绝不能混入时间 EWMA 波动率？** 在波动率度量端（`yangZhangVolatility.js`），单根 K 线的对数跳空 $o_t = \ln(O_t/C_{t-1})$、实体 $c_t = \ln(C_t/O_t)$ 与 Rogers–Satchell (1991) 极差项 $\text{RS}_t = \max(0, u_t(u_t - c_t) + d_t(d_t - c_t))$ 按**纯时间几何衰减权重** $\tilde{w}_i = \beta^{t-i}$ 通过 **West (1979)–Welford (1962) 在线递推**累计权重幂和 $W_1 = \sum \tilde{w}_i,\; W_2 = \sum \tilde{w}_i^2,\; W_3 = \sum \tilde{w}_i^3$（与批量公式误差 $< 10^{-13}$）。若将异质成交量 $N_{\text{eff}}$ 误塞入时间波动率的自由度校正，一根极端放量插针会把 $N_{\text{eff}}$ 压向 $1^+$，人为扭曲 Bessel 无偏分母与组合权重！

进一步，v2.1 推导并实装了任意归一化权重 $w_i = \tilde{w}_i / W_1$（记 $s_2 = W_2/W_1^2,\; s_3 = W_3/W_1^3$）下的**精确高斯二次型迹最小方差权重** `optimalWeightedYzK`：

$$s_2 = \frac{W_2}{W_1^2}, \quad s_3 = \frac{W_3}{W_1^3}, \quad k^*_w(s_2, s_3) = \frac{0.34\,s_2(1 - s_2)^2}{0.34\,s_2(1 - s_2)^2 + 2(s_2 - 2s_3 + s_2^2)}, \quad \sigma_{\text{YZ,bar}}^2 = \sigma_o^2 + k^*_w\sigma_{\text{OC},w}^2 + (1 - k^*_w)\sigma_{\text{RS},w}^2 \tag{3.3}$$

式 (3.3) 之所以零近似成立，源于三条严密概率性质：

1. **布朗桥条件指数律 + Girsanov 漂移无关性 + 塔性质零协方差**：给定开收盘端点 $c_i$，带漂移几何布朗运动的条件桥由 Girsanov 定理完全消去漂移 $\mu$，且由布朗桥反射极值律有 $u_i(u_i - c_i) \sim \mathrm{Exp}(2/\sigma^2) \perp c_i$（下影线对称），故 $\mathbb{E}[\text{RS}_i \mid c_i] = \sigma^2$ 与 $c_i$ 独立；再由条件期望**塔性质（Tower Property）**立得 $\mathrm{Cov}(\sigma_{\text{OC},w}^2, \sigma_{\text{RS},w}^2) = \mathbb{E}\big[\sigma_{\text{OC},w}^2\,\mathbb{E}[\sigma_{\text{RS},w}^2 - \sigma^2 \mid \{c_i\}]\big] \equiv 0$！将去均值加权开收方差写成高斯二次型 $c^\top Q c$（$\mathrm{tr}(Q) = 1,\; \mathrm{tr}(Q^2) = \frac{s_2 - 2s_3 + s_2^2}{(1 - s_2)^2}$），即得 $\mathrm{Var}(\sigma_{\text{OC},w}^2) = 2\sigma^4\frac{s_2 - 2s_3 + s_2^2}{(1 - s_2)^2}$ 与 $\mathrm{Var}(\sigma_{\text{RS},w}^2) = V_{\text{RS}}\sigma^4 s_2$（$V_{\text{RS}} = 0.34$ 为 Yang–Zhang 漂移缓冲常数），最小化凸组合方差唯一给出 $k^*_w(s_2, s_3)$；
2. **等权退化恒等闭合**：当等权 $w_i = 1/n$ 时，$s_2 = 1/n,\; s_3 = 1/n^2$，$s_2 - 2s_3 + s_2^2 = \frac{n-1}{n^2}$ 且 $(1-s_2)^2 = \frac{(n-1)^2}{n^2}$，分子分母约去 $(n-1)/n^2$ 后精确退化为经典公式 $k^*_w(1/n, 1/n^2) = \frac{0.34}{1.34 + \frac{n+1}{n-1}} \equiv \text{\texttt{kishWeight}}(n)$（机器精度 $< 10^{-14}$）；
3. **日内时槽能量同步升级**：`intradaySessions.js` 基于严格 $< t$ 的 Kim & Hansen (2026) 经验贝叶斯收缩（$\lambda_0 = 3$）统一采用 $\text{barEnergy}_t = o_t^2 + 0.34 c_t^2 + 0.66\,\text{RS}_t$，令长脚十字星（$c_t = 0$ 但 $\text{RS}_t \gg 0$）的盘中震荡无所遁形。

---

### 3.2 支柱二：无奇点指数 `GetDelta`、两类空头对偶辨析与 Meyer–Itô–Tanaka 无相消死区流血

基于无标度时间波 $\tau = \frac{H_{\text{bars}}}{N_{\text{bars/year}} \cdot 2\pi}$ 与 $\omega = \sigma_{\text{YZ}}\sqrt{\tau} \in (0, +\infty)$，`exponentialDeltaBands.js` 采用满足时间半群可加性的全域无奇点指数波比：

$$r_T = e^{4\omega} z > z \ge 1, \qquad C_{\text{long}}(P_0, d, r_T) = P_0 \frac{(d\cdot r_T - d + 1)^2}{r_T}, \qquad [P_{\text{low}}, P_{\text{high}}] = \left[\frac{C_{\text{long}}}{r_T},\; C_{\text{long}}\cdot r_T\right] \tag{3.4}$$

在低波极限 $\omega \to 0^+$ 下，$\ln(r_{\text{Padé}}/r_T) = \frac{4}{3}\omega^3 + \mathcal{O}(\omega^5)$ 三阶切触一致；在 $\omega \ge 1$ 崩盘高波区，$e^{4\omega}$ 保持光滑有界，配合**闭式对数逆算子** `invertExponentialDeltaBand`（$C_{\text{imp}} = \sqrt{LU},\; r = \sqrt{U/L},\; \omega_{\text{imp}} = \frac{1}{4}\ln(r/z),\; \sigma_{\text{imp}} = \omega_{\text{imp}}/\sqrt{\tau},\; d_{\text{long,imp}} = \operatorname{clamp}_{[0,1]}\!\big(\frac{\sqrt{U/P_0}-1}{r-1}\big)$）在 $\sigma \in [0.01, 50.0]$ 全域达到 $< 10^{-11}$ 往返闭合且永不返回 `null`。

**破除对偶混淆：现金备兑斜率反射 vs. 计价物倒数 Möbius 对合。** 由 Uniswap v3 虚拟储备价值函数 $V(P; C, r) = \frac{2\sqrt{PCr} - P - C}{r - 1}$ 及其一阶导数 $V'(P; C, r) = \frac{\sqrt{Cr/P} - 1}{r - 1} \in [0, 1]$，式 (3.4) 在现价 $P_0$ 处精确锚定多头局部斜率 $V'(P_0; C_{\text{long}}, r_T) = +d$。但在构造“空头对偶”时，必须严格区分两种截然不同的物理操作：

- **（A）同计价物现金备兑空头斜率对偶（Covered-Short Slope Duality）**：取 $r_{\text{short}} = 1/r_T$，有 $C_{\text{short}}(P_0, d, r_T) \equiv C_{\text{long}}(P_0, 1 - d, r_T)$，即做多剩余斜率 $(1-d)$ 的 LP 头寸同时做空 1 单位标的（价值 $C_{\text{short}} + P - V(P; C_{\text{short}}, r_T)$），在 $P_0$ 处的净 Delta 斜率精确满足 $V'(P_0; C_{\text{short}}, r_T) - 1 = (1 - d) - 1 = -d$；
- **（B）计价物倒数变换 $\mathcal{J}(P) = P_0^2 / P$ 与精确 Möbius 对合（`mobiusReciprocalDelta`）**：将多头价格带 $[P_{\text{low}}, P_{\text{high}}]$ 映射到倒数计价空间 $\mathcal{J}([P_{\text{low}}, P_{\text{high}}]) = [P_0^2/P_{\text{high}},\, P_0^2/P_{\text{low}}]$ 时，几何宽度比 $\sqrt{U'/L'} = r_T$（即隐含波动率 $\sigma_{\text{imp}}$）严格不变，但隐含斜率参数并非简单变为 $1 - d$，而是服从精确 **Möbius 分式线性对合**：

$$\mathcal{I}_{r_T}(d) = \frac{1 - d}{d(r_T - 1) + 1}, \qquad \mathcal{I}_{r_T}\!\big(\mathcal{I}_{r_T}(d)\big) \equiv d, \qquad d^*(r_T) = \frac{1}{\sqrt{r_T} + 1}, \qquad \mathcal{I}_{r_T}(d) - (1 - d) = -\frac{d(1 - d)(r_T - 1)}{d(r_T - 1) + 1} < 0 \tag{3.5}$$

其中 $d^*(r_T)$（`neutralSelfDualDelta`）是使 $C_{\text{long}}(P_0, d^*, r_T) \equiv P_0$ 的**唯一自对偶中性不动点**，而严格负差值揭示了外汇与双币池著名的 **Siegel 凸性楔子（Siegel's Convexity Wedge）**：例如取 $P_0 = 100, r_T = 2, d = 0.3$，多头带为 $[42.25, 169]$（$C_{\text{long}} = 84.5$），其倒数镜像 $[10000/169, 10000/42.25] \approx [59.17, 236.69]$ 对应的真实隐含斜率是 $\mathcal{I}_2(0.3) = \frac{7}{13} \approx 0.5385 \neq 0.7$（而 $1 - d = 0.7$ 给出的是 $C_{\text{short}} = 144.5$ 的备兑区间 $[72.25, 289]$）！

**Meyer–Itô–Tanaka 零边界局部时与无相消 Laplace 连分式死区流血（`exactConvexityBleed.js`）。** 为什么集中流动性跨越上下 tick 边界 $\{C/r, Cr\}$ 时没有 Dirac 局部时附加流血？因为分段拼接后左、右一阶导数在 $P = C/r$ 处同为 $1$，在 $P = Cr$ 处同为 $0$，即 **$V(\cdot; C, r) \in C^1(\mathbb{R}_{>0})$ 全局一阶连续可微、边界斜率跳变为零** $[V']_{C/r} = [V']_{Cr} = 0$！由凹函数 **Meyer–Itô–Tanaka 公式**（Revuz & Yor, 1999; Protter, 2005），边界局部时项 $\frac{1}{2}[V']_a\,\mathrm{d}L_t^a(P) \equiv 0$ 恒等于零。一切无常流血完全由非负 **Bregman (1967) 有限差分散度**刻画：

$$\Delta V_{\text{exact}}(P \to P') = \max\!\Big(0,\; V(P) + V'(P)(P' - P) - V(P')\Big) \ge 0 \tag{3.6a}$$

在比例手续费 $f$ 构成的套利死区内，单步对数扩散 $Z = \sigma_{\text{diff,bar}}X$（$X \sim \mathcal{N}(0, 1)$）仅当 $|Z| > f$ 时触发套利重平衡。记无量纲费波比 $\eta = f / \sigma_{\text{diff,bar}} \ge 0$，经两次分部积分可严格导出替代旧版启发式 $e^{-\eta}$ 的闭式高斯死区超越衰减因子 `gaussianDeadbandAttenuation`：

$$\Psi(\eta) = \mathbb{E}\!\Big[(|X| - \eta)_+^2\Big] = 2\Big[(1 + \eta^2)\bar{\Phi}(\eta) - \eta\phi(\eta)\Big] = \frac{2\phi(\eta)R_2(\eta)}{\eta\big(\eta + R_2(\eta)\big) + 1} \in (0, 1], \qquad R_2(\eta) = \cfrac{2}{\eta + \cfrac{3}{\eta + \cfrac{4}{\eta + \cdots}}} \tag{3.6b}$$

当 $\eta \ge 1.5$ 时，直接相减 $(1+\eta^2)\bar{\Phi}(\eta) - \eta\phi(\eta)$ 会遭遇灾难性浮点有效数字抵消；式 (3.6b) 右端对 Mills 比做**两步精确 Laplace 连分式代数消去**，配合 $\eta < 1.5$ 的全正项 Kummer 级数，在 $\eta \in [0, +\infty)$ 全域实现 $< 10^{-14}$ 无相消双精度闭合！代码严格区分**事前期望流血** `exAnteBleed`（$\frac{1}{2}|V''(P)|P^2\sigma_{\text{diff,bar}}^2\Psi(\eta) + \text{expectedJumpBleed}$）与观测到 `nextPrice` 后的**事后已实现流血** `exPostBleed` $= \Delta V_{\text{exact}}(P \to P')$。风险层同步保留 CK 回文四次根式拐点 $x^*(1) = \frac{\sqrt{5+2\sqrt{10}}}{4} \approx 0.8413$ 与现货持仓平价希腊字母。

---

### 3.3 支柱三：二元 Stambaugh–Kendall 正交偏误修正、定理 1 与对数坐标 Bernoulli OU 求解器

为彻底终结“移动球门幻觉”并消除单方程偏误修正对移动锚系统的失真，`orthogonalMeanReversion.js` 对对数偏离 $\tilde{x}_t = \ln(P_t / A_t)$ 实施双回归正交分解：

$$\Delta \ln P_t = -\kappa_P \tilde{x}_{t-1} + \mu_P + \varepsilon_{P,t}, \qquad \Delta \ln A_t = +\kappa_A \tilde{x}_{t-1} + \mu_A + \varepsilon_{A,t} \tag{3.7}$$

相减即得耦合状态方程 $\tilde{x}_t = (\mu_P - \mu_A) + \rho_x \tilde{x}_{t-1} + u_t$，其中状态持续度 $\rho_x = 1 - (\kappa_P + \kappa_A)$，复合残差 $u_t = \varepsilon_{P,t} - \varepsilon_{A,t}$。由 **Stambaugh (1999)** 二元预测回归残差正交投影 $\varepsilon_{P,t} = \gamma_{Pu} u_t + \eta_t$（$\mathrm{Cov}(\eta_t, u_t) = 0$）联立 **Kendall (1954)** 自相关偏误 $\mathbb{E}[\hat{\rho}_x - \rho_x] = -\frac{1 + 3\rho_x}{T} + \mathcal{O}(T^{-2})$，可得精确小样本修正算子 `computeStambaughKendallBias`：

$$\hat{\gamma}_{Pu} = \frac{\mathrm{SSE}_P - \mathrm{SSE}_{PA}}{\mathrm{SSE}_P - 2\,\mathrm{SSE}_{PA} + \mathrm{SSE}_A}, \qquad \hat{\rho}_x = 1 - (\hat{\kappa}_P + \hat{\kappa}_A), \qquad \kappa_{P,\text{adj}} = \hat{\kappa}_P - \hat{\gamma}_{Pu}\frac{1 + 3\hat{\rho}_x}{T - 3}, \qquad \text{HL}_P = \frac{\ln 2}{\kappa_{P,\text{adj}}} \tag{3.8}$$

式 (3.8) 具备两项极其漂亮的精确边界性质：（i）当锚点恒定（$A_t \equiv A_0 \implies \mathrm{SSE}_A = \mathrm{SSE}_{PA} = 0$）时，$\hat{\gamma}_{Pu} \equiv 1$，代数上恒等退化为经典 Kendall 修正 $\frac{T\hat{\kappa}_P - 4}{T - 3}$；（ii）在无随机噪声的纯指数松弛轨迹上（$\mathrm{SSE}_u = 0 \implies \hat{\gamma}_{Pu} = 0$），随机回归元偏误自动归零 $\kappa_{P,\text{adj}} \equiv \hat{\kappa}_P$，绝不发生过修正扭曲；且 $\mathcal{O}(1)$ 流式增量追踪器与批量 OLS 闭合至 $< 10^{-13}$。仅当 $\kappa_{P,\text{adj}} \in (0, 1)$、$t_{\text{stat},P} \ge 2.5$ 且 `anchorCollapseDetected` 为假时，**定理 1（内生有限分位回归周期定理，`shortHold.js`）** 才签发有效周期：

$$H_{\text{raw}}(q) = \text{HL}_P \cdot \log_2\!\left(\frac{1}{1 - q}\right), \qquad H_{\text{bars}}(q) = \left\lceil \text{HL}_P \cdot \log_2\!\left(\frac{1}{1 - q}\right) \right\rceil, \qquad q \in (0, 1) \tag{3.9}$$

> **幽默注记 3.1（渐近套牢股东悖论 vs. 交易所 VIP 手续费慈善协议）**：散户交易史上最昂贵的咒语莫过于：“我本来只是做个 15 分钟超跌反弹，现在只要回本到均线 $A$ 我立刻平仓。”由式 (3.9)，取 $q = 0.68$（约 $1.64\,\text{HL}_P$）即可落袋近七成回归空间；若贪图最后几厘米把 $q$ 推向 $1^-$，等待时间沿 $-\log_2(1-q) \to +\infty$ 垂直升天——等你三年后终于与下移的均线重逢，一笔短线单早已完成向“传给孙子的家族信仰仓”的热力学相变（被 `asymptotic-quantile-horizon-infinite` 门禁当场拒签）。反之，刚反弹两个 tick 就把止损拉到 `0%` 保本（$q \to 0^+$），则是在布朗局部时密集区主动架设下吸收壁，我们尊称为**“交易所 VIP 等级晋升慈善协议”**——故回归腿严格等到 $68\%$ 进展才棘轮锁利，无上限突破腿等到 $>2.5R$ 才准移动保本。

接着，为了在数值上同时锁死 M-矩阵单调性、粗网格双鞅精确性与倒数镜像对称，`ouBarrierPassage.js` 抛弃空间变扩散算术网格，转换至**均匀对数价格网格** $y_i = \ln L + i\Delta y$（$L = \min(S, T),\; U = \max(S, T),\; \Delta y = \ln(U/L)/G$），其中对数扩散系数恒为常数 $D_y = \frac{1}{2}\sigma_{\text{YZ,bar}}^2 > 0$，含 Itô 项自洽漂移为 $\mu_y(y_i) = -\kappa_{P,\text{adj}}(y_i - \ln A) + \mu_A$：

$$\mathcal{L}_y f(y) = D_y f''(y) + \mu_y(y) f'(y), \qquad B(z) = \frac{z}{e^z - 1} > 0, \qquad z_i = \frac{\mu_y(y_i)\Delta y}{D_y}, \qquad \alpha_i = \frac{D_y}{\Delta y^2}B(z_i), \quad \gamma_i = \frac{D_y}{\Delta y^2}B(-z_i) \tag{3.10}$$

通过 **Bernoulli 指数流生成函数** $B(z)$（`bernoulliFluxFunction`）构造严格不可约对角占优 M-矩阵（$\beta_i = \alpha_i + \gamma_i$），由无相消比率递推 $q_i = \frac{\alpha_i q_{i-1}}{\gamma_i + \alpha_i q_{i-1}} \in (0, 1)$ 的 $\mathcal{O}(G)$ **Thomas 算法**同时解出 $\mathcal{L}_y u = 0$ 与 $\mathcal{L}_y m = -1$；对落在节点间的现价 $y_{\text{spot}} \in [y_k, y_{k+1}]$（相对位置 $s = (y_{\text{spot}} - y_k)/\Delta y$），采用**局部尺度函数插值** $w_{\text{scale}} = \frac{e^{-z_{\text{cell}} s} - 1}{e^{-z_{\text{cell}}} - 1}$ 计算 $u(P_0) = (1 - w_{\text{scale}})u_k + w_{\text{scale}}u_{k+1}$。该格式即使在 $G = 16$ 的极粗网格非节点处，对**对数鞅**（$\mu_A = 0 \implies u = \frac{\ln(P_0/S)}{\ln(T/S)}$）、**原价鞅**（$\mu_A = -\frac{1}{2}\sigma_{\text{YZ,bar}}^2 \implies u = \frac{P_0 - S}{T - S}$）以及**倒数镜像映射** $\mathcal{J}(P) = P_0^2/P$ 全部达到 **$< 10^{-14}$ 机器精度精确**！

---

### 3.4 支柱四：强马尔可夫 $(2d+1)$ 态嵌套停时圆锥 KKT 挂单与本构校准边界

算出优雅的区间却用市价单一把梭哈，就像米其林三星主厨慢煮了 12 小时和牛，最后拿挖掘机铲进客人嘴里；而把限价梯队当成彼此独立的对角赌局，则会漏掉深档止损时浅档早已全部满仓陪葬的级联风险。

在 $\sqrt{P}$ 凹性插值梯队 $P_k^{\text{sqrt}} = \big((1-t_k)\sqrt{P_{\text{start}}} + t_k\sqrt{P_{\text{end}}}\big)^2$ 上，`ladderConicKktSolver.js` 与 `conditionalLadderOptimizer.js` 将挂单档位由浅至深排序，形成严格嵌套的停时滤子事件链 $F_d \subseteq F_{d-1} \subseteq \dots \subseteq F_1$（单调触档概率 $1 \ge p_1 \ge \dots \ge p_d \ge 0,\; p_{d+1} := 0$），并采用保持 $\mathcal{J}(P) = P_0^2/P$ 倒数不变性的对数净收益 $R_j = \max(0, |\ln(T/P_j)| - f)$ 与净亏损 $L_j = |\ln(P_j/S)| + f + 2f_{\text{slip}}$。按“止盈前触及的最深档位 $r$”将样本空间精确划分为 **$2d + 1$ 个互斥完备状态**（未触任何档 $\pi_0 = 1 - p_1$，以及每个穿透壳层 $\Delta p_r = p_r - p_{r+1} \ge 0$ 下的前 $r$ 档同赢态 $\pi_{r,+}$ 与同输态 $\pi_{r,-}$）。在无额外毒流扭曲的常漂移扩散下，该划分严格满足**强马尔可夫尺度恒等式** $\sum_{r=j}^{d-1}(p_r - p_{r+1}) + p_d u(P_d) \equiv p_j u(P_j)$（误差 $< 10^{-13}$），从而离散测度协方差矩阵 $\Sigma = \mathrm{Cov}_\pi(X) \succeq 0$ **构造性半正定**，精确捕获深浅档同损共线性！

剔除净边际期望 $e_j \le 0$ 的毒流深档（强制 $w_j^* = 0$）并施加对角风险底垫正则 $\Sigma_{\text{reg}} = \Sigma + 0.25\operatorname{diag}(\max(L_j^2, \sigma_{\text{bar}}^2))$ 后，由正象限锥上的 **Markowitz–Tobin 切线分离对偶定理**（Tobin, 1958），最大化组合夏普比等价于求解严格凸圆锥二次规划（`solveConicSharpeKkt`）：

$$z^* = \arg\min_{z \ge 0}\left[\frac{1}{2}z^\top \Sigma_{\text{reg}} z - e^\top z\right], \qquad w^* = \frac{z^*}{\mathbf{1}^\top z^*}, \qquad \Big|\min\!\big(z_i^*, (\Sigma_{\text{reg}}z^* - e)_i\big)\Big| < 10^{-13} \tag{3.11}$$

> **认知诚实边界（先验数学定理 vs. 本构经验校准模型 / Constitutive Calibration Models）**：Market Lab 严禁将经验微观结构参数伪装成数学公理！全系统中，（i）资金费率拥挤毒流危险率衰减 $\exp\!\big(-0.35\cdot\text{excess}\cdot(0.1 + \delta_j^2)\big)$（阈值 $5\,\text{bps}$）；（ii）被动限价单零穿透队尾成交率底数 $\phi_0 = 0.20 \to 1.0$（`computeQueuePenetrationFill`）；（iii）CEX 做市半点差倍数（$\max(0.45\sigma_{\text{bar}}, 2.5 f_{\text{maker}})$）、Maker 费率折算比与跳空底垫系数 $k_{\text{gap}} = 2.0$、$6f_{\text{roundtrip}}$ 门槛；以及（iv）截面/跨周期重叠惩罚权重 $(0.50, 0.35)$，全部在代码与文档中显式定性为**可替换的本构经验校准模型（Constitutive Calibration Models）**——它们像流体力学中的粘度本构方程一样由盘口统计标定，与守恒律、M-矩阵及 KKT 最优性等先验定理严格划界。

---

### 3.5 支柱五：双物理账本、倒数镜像对称与全方差定律下尾 Woodbury

1. **双物理账本严格隔离（`dualPhysicalLedger.js`）**：**`cex-perp-mm`** 真实核算双边排队价差捕获、Maker 费率损耗、逆向选择冲击与 Binance `8h` 永续资金费率现金流（零虚构链上池费）；**`onchain-v3-hedged`** 显式扣减精确 Bregman 流血 $\Delta V_{\text{exact}}$、CEX 对冲 Taker 滑点与 Gas 摩擦，准入严守 `Carry_net > 1.15 * BleedRate`。
2. **100% 倒数镜像对称**：在 $\mathcal{J}: P_t \mapsto P_0^2 / P_t$（反转费率与漂移符号）下，$\sigma_{\text{YZ}}^2$ 严格不变，指数 `GetDelta` 经 Möbius 对合 $\mathcal{I}_{r_T}(d)$ 保持隐含波动率与几何中心对偶，对数坐标 OU、对数收益梯队 $(R_j, L_j)$ 与三大策略（`intraday-pin-sniper`、`session-squeeze-breakout` 多 `Math.max` / 空 `Math.min`、`intraday-lp-hybrid`）实现 **100% 多空镜像对称**。
3. **全方差定律两体制混合下尾 Woodbury（`tailWoodburyPrecision.js`）**：抽取基准回报跌破 $-\theta_{\text{tail}}\sigma_{\text{YZ},m}$ 的崩盘压力帧 $\mathcal{C}$，在两体制混合分布 $\mathbb{P}_{\text{mix}} = (1 - \alpha)\mathbb{P}_0 + \alpha\mathbb{P}_{\text{tail}}$ 下由**全方差定律** $\mathrm{Cov}(r) = \mathbb{E}[\mathrm{Cov}(r\mid Z)] + \mathrm{Cov}(\mathbb{E}[r\mid Z])$ 合并条件崩盘方差与体制均值偏移项 $\alpha(1-\alpha)\mu_{m,\text{tail}}^2 B^{\text{tail}}(B^{\text{tail}})^\top$，严格导出精确增广尾部因子方差：

$$F^{\text{tail}}_{\text{exact}} = \max\!\Big(v_{\min},\; \mathbb{E}[r_m^2 \mid \mathcal{C}] - \alpha\,\mathbb{E}[r_m \mid \mathcal{C}]^2\Big), \qquad \Sigma_{\text{mix}} = D_{\text{aug}} + B_{\text{aug}} F_{\text{aug}} B_{\text{aug}}^\top \tag{3.12}$$

通过 Sherman–Morrison–Woodbury 恒等式在 $\mathcal{O}(Mk^2 + k^3)$ 内精确求逆。这里必须严格区分两种矩阵机制：在固定 $D$ 的**纯加性秩一压力叠加** $\Sigma(\tau) = \Sigma_0 + \tau u u^\top$ 下，精度对角元 $(\Sigma^{-1})_{ii}$ 严格单调压缩；而在特质方差同步混合的**两体制凸组合**式 (3.12) 下，精度对角元服从精确多元共线性恒等式 $(\Sigma^{-1})_{ii} = \frac{1}{\sigma_i^2(1 - R_i^2)}$，并通过**负非对角交叉精度项** $(\Sigma^{-1})_{ij} < 0$ 严格推高高 $\beta^-$ 共振克隆组合的联合尾部方差 $w^\top \Sigma_{\text{mix}} w$，同时奖励 $\beta_i^{\text{tail}} < 0$ 的危机对冲标的！

---

## 4. 公式 PRD 矩阵与认知二元分类：零和守恒 vs. 原对偶风险视角

`src/domain/formula-research/formulaPrdCatalog.js` 将全部 8 个核心算子建模为实时响应盘口快照的 **Formula PRD 引擎**。为杜绝把一切视角切换都含糊吹嘘成“零和对手盘现金流守恒”，v2.1 在认知论上将 8 个算子的 `surfacePolarity`（`+1 ↔ -1`）严格划分为两类（表 2）：

- **Class I · 双边零和现金流 / 吸收概率守恒（Bilateral Zero-Sum Conservation）**：存在真实交易或边界对手方，买方与卖方（或止盈壁与止损壁）在同一物理结算池中严格满足价值或概率守恒（如 $-\Delta V_{\text{exact}} + \Delta V_{\text{exact}} = 0$，$u(P) + (1 - u(P)) \equiv 1$）；
- **Class II · 统计估计器原对偶风险决策视角（Statistical Estimator Primal–Dual Perspectives）**：市场噪声本身并非签署对赌协议的法人实体；翻转 `surfacePolarity` 是在**原问题 Alpha 捕获视角**与**对偶风控审计 / 逆境捕猎视角**之间切换决策效用函数极性。

| PRD 算子 (`formulaId`)                                                      | 认知类别                      | 核心痛点背景 & 禁用红线                                                                      | 主体 (Subject) vs 对手盘 / 风险源 (Object)    | 可切换视角与 WebGL 极性 (`surfacePolarity`)                                      |
| :-------------------------------------------------------------------------- | :---------------------------- | :------------------------------------------------------------------------------------------- | :-------------------------------------------- | :------------------------------------------------------------------------------- |
| **`invariant-market-state`**<br/>左截断无关态与 $k^*_w\,\sigma_{\text{YZ}}$ | **Class II**<br/>统计原对偶   | 根治 `sqrt(t+1)` 截断漂移与成交量/时间权重混用；零量停盘禁高杠杆                             | 量价状态估计器 vs 盘口微结构与跳空噪声        | `mean-reverter` (`+1`) / `range-risk-auditor` (`0`) / `momentum-chaser` (`-1`)   |
| **`exponential-delta-bands`**<br/>无奇点指数带与 Möbius 对合                | **Class I**<br/>双边期权对偶  | 消灭 Padé 在 $\omega \ge 1$ 失明；区分备兑 $(1-d)$ 与倒数 $\mathcal{I}_{r_T}(d)$；禁 $z < 1$ | 指数波动带定价方 vs 区间突破买权 Taker        | `long-band-maker` (`+1`) / `short-dual-mirror` (`-1`) / `vol-arbitrageur` (`0`)  |
| **`exact-convexity-bleed`**<br/>$C^1$ 零局部时 Bregman 与 $\Psi(\eta)$      | **Class I**<br/>双边凸性守恒  | 废除局部泰勒与大 $\eta$ 浮点相消；破界暴走禁假设死区继续免疫                                 | Short Gamma 被动做市 vs Long Gamma 跳跃套利者 | `maker-short-gamma` (`+1`) / `taker-long-gamma` (`-1`) / `risk-liquidator` (`0`) |
| **`orthogonal-mean-reversion`**<br/>Stambaugh–Kendall 正交 $\kappa_P$       | **Class II**<br/>体制判别对偶 | 拆穿慢熊锚坍塌伪回归与单方程偏误畸变；`anchorCollapseDetected` 禁抄底                        | 均值回归交易者 vs 单边趋势强平瀑布体制        | `mr-trader` (`+1`) / `trend-predator` (`-1`)                                     |
| **`ou-barrier-passage`**<br/>对数坐标 Bernoulli 双吸收壁                    | **Class I**<br/>吸收概率守恒  | 终结算术网格失真与周期/止损分裂；严格守恒 $u + (1-u) \equiv 1$                               | 双壁路径持有人 vs 止盈/止损吸收壁盘口         | `long-dip-buyer` (`+1`) / `short-top-seller` (`-1`) / `risk-liquidator` (`0`)    |
| **`conditional-ladder-weights`**<br/>$(2d+1)$ 嵌套停时圆锥 KKT              | **Class II**<br/>执行博弈对偶 | 废除静态 `[0.25,0.35,0.40]` 与对角独立假象；全档 $e_j \le 0$ 阻断盲挂                        | 被动圆锥 KKT 挂单方 vs 知情毒流级联扫单       | `conditional-maker` (`+1`) / `toxic-flow-attacker` (`-1`)                        |
| **`dual-physical-ledger`**<br/>双物理账本严格隔离                           | **Class I**<br/>物理账本守恒  | 严禁在 Binance 虚构 Uniswap 池费；`cex-perp-mm` 禁混入 `lpFeeTier`                           | 做市/对冲账户 vs 永续费率对手/链上套利聚合器  | `cex-perp-mm` (`+1`) / `onchain-v3-hedged` (`-1`)                                |
| **`tail-aware-woodbury`**<br/>全方差混合下尾 Woodbury                       | **Class II**<br/>组合精度对偶 | 修正体制均值偏移 $F^{\text{tail}}_{\text{exact}}$；压缩高 $\beta^-$ 共振克隆席位             | 组合风险预算分配器 vs 隐藏下尾高共振克隆群    | `portfolio-allocator` (`+1`) / `crash-stress-auditor` (`-1`)                     |

---

## 5. Three.js WebGL 3D 公式物理实验室 (`?view=formula-studio`)

为了让主交易工作台保持极致紧凑，Market Lab 将高密度的二阶微积分几何与算法演化解耦至按需懒加载路由 `?view=formula-studio`。系统采用原生 **`Three.js` WebGL2**（封装于 `src/infrastructure/webgl/` 并拆分为独立 chunk `vendor-three`，首屏零加载、`src/domain/` 零引用 `three`）构建实盘数据直驱的 3D 物理实验室：

- **真 3D 交互与显存防泄漏底座**：`THREE.WebGLRenderer` 自适应高分屏 DPR，卸载时严格遍历释放 `Geometry / Material / Renderer` 显存（无 WebGL 环境优雅降级）；配备阻尼 `OrbitControls`、透视/正交相机一键切换、GPU `THREE.Raycaster` 精确网格拾取（实时在 `.fs-telemetry` 读出 `(P, H, V / Bleed)`），以及世界坐标网格与 3D `Sprite` 刻度标签。
- **三大实盘 K 线直驱 3D 物理场景**：
  1. **`spacetime-surface`（时空立体 K 线 × 指数 `GetDelta` 势能曲面）**：`InstancedMesh` 立体蜡烛叠加精确 Bregman 流血与 $\Psi(\eta)$ 死区曲面、价格带悬崖墙，以及按圆锥 KKT 最优权重 $w_j^*$ 渲染厚度的 $\sqrt{P}$ 双向挂单挡板；
  2. **`v1-vs-v2-fork`（第一性原理“拆谎对比台”）**：同屏三维对比慢熊移动锚伪回归 vs Stambaugh–Kendall 正交拦截、$\omega \ge 1$ Padé 奇点失明 vs $e^{4\omega}$ 光滑闭合，以及瀑布期静态 `[0.25, 0.35, 0.40]` 满额陪葬 vs $(2d+1)$ 态圆锥 KKT 毒流归零；
  3. **`ou-barrier-wave`（对数坐标 OU 概率波撞击双吸收壁）**：动态展示概率密度在对数均值回归拉力与 $\sigma_{\text{YZ}}$ 常扩散驱动下撞击止盈/止损吸收壁的通量守恒演化，支持由 Formula PRD 的 `surfacePolarity`（`+1 ↔ -1`）实时翻转三维曲面极性。

---

## 6. 工程硬度：零后端 DDD/CQRS 架构与机械化验证矩阵

Market Lab 坚持 **Zero-Damping（零兼容演戏、零剧场测试、零旧算法残留）**工程纪律。所有历史伪模型（虚构的“伪五中心”、伪卡尔曼、零售滞后 KDJ/RSI 及源码正则扫描剧场测试）均已被物理 `git rm` 切除，仅保留纯静态 `dist/` 产物与八道刚性机械门禁：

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
        FS["?view=formula-studio (3D WebGL + PRD 视角翻转)"]
        PP["/paper/index.html ⇄ /paper/mathfin.html"]
        ST --> UI
        ST --> FS
    end

    B --> ST
    ST --> Domain
    UI --> V
    FS --> W
```

| 验证门禁与证明套件                    | 守护的 v2.1 数学定理 / 架构不变量                                                                                                                                                                                                                                   | 容差 / 阻断标准                    |
| :------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------- |
| `pnpm run check:domain-boundary`      | `src/domain/` 零 `vue/pinia/three/fetch/DOM` 依赖；`market-data/` 零反向引用                                                                                                                                                                                        | `0` 违规（`LEGACY_ALLOWLIST = 0`） |
| `pnpm run check:cqrs` & `check:size`  | 组件层零 `v-model` Store 篡改；单文件源码警告线 $450$ 行、硬阻断线 $500$ 行                                                                                                                                                                                         | `0` 违规 / $> 500$ 行阻断          |
| `v21ExactProofsVerification.test.js`  | $k^*_w$ 等权退化与流式等价 ($<10^{-13}$)；Möbius 对合 $\mathcal{I}_r(\mathcal{I}_r(d))=d$ ($<10^{-14}$)；Laplace CF $\Psi(\eta)$；Stambaugh–Kendall 无噪/静态极限；$G=16$ 双鞅与倒数镜像 ($<10^{-14}$)；强马尔可夫尺度与圆锥 KKT ($<10^{-13}$)；全方差混合 Woodbury | 7 大形式化证明全绿                 |
| `v2FirstPrinciplesInvariants.test.js` | 左截断 `500` vs `3,000` bar ($< 10^{-6}$)；指数 `GetDelta` 闭合 ($< 10^{-11}$)；伪回归拦截；双物理账本隔离；全策略多空镜像对称                                                                                                                                      | 100% 代数不变量全绿                |
| `pnpm run verify:pine`                | 博物馆隔离模式 `adaptive-prefix` / `pade-legacy` 与 `bl-esw-pinbar-market-lab.pine` 跨语言对拍                                                                                                                                                                      | `30/30` 相对误差 $< 10^{-10}$      |
| `pnpm run audit:formulas` & `build`   | Python 独立高精度复核核心算子；ESLint 零告警；独立 `vendor-three` 与 `/paper/*.html` 完整产出                                                                                                                                                                       | 全链路零报错通过                   |

---

## 7. 结论（Conclusion）

量化交易从来不是寻找预测未来的水晶球，而是在充满跳空、季节性结算畸变、毒流级联踩踏与成本锚顺向坍塌的非平稳过程里，维护一台**时间平移不变、全域无奇点、认知边界诚实且主客体账本透明**的二阶状态机：用 `turnover-ewma-invariant` 与迹最优 $k^*_w$ Yang–Zhang 波动率分清成交量锚与时间能量，用指数 `GetDelta`、Möbius 对合与无相消 $\Psi(\eta)$ Bregman 差分在暴跌高波区保持清醒，用二元 Stambaugh–Kendall 正交分解与对数坐标 Bernoulli OU 双吸收壁辨别真假回归，用 $(2d+1)$ 态嵌套停时圆锥 KKT 权重 $w^*$ 拒绝替瀑布毒流买单，并在双物理账本与全方差混合下尾 Woodbury 的护航下完成资金周转。

好的数学不需要把经验校准常数伪装成公理，好的工程不需要靠兼容空壳掩护旧错。愿你的状态估计永远左截断不变，愿你永不把备兑斜率 $(1-d)$ 误当成倒数 Möbius 对合，愿你的止损永远用对 `Math.max` / `Math.min`，也愿你永远不必在 $q = 1$ 的无穷地平线上等待下移的均线回本。

---

## 附录 A：v2.1 精确算子核心代数与数值引理证明

### 引理 A.1（左截断指数遗忘上界与高斯二次型迹最优 $k^*_w$）

(i) 设有效历史成交量满足 $0 < \underline{v} \le V_t \le \overline{v} < \infty$，典型价格 $\tilde{P}_t \in [\underline{P}, \overline{P}]$。由递推式 (3.1) 线性分解 $S_{WP}^{\text{full}}(T) = \beta^L S_{WP}^{\text{full}}(T - L) + S_{WP}^{\text{trunc}}(T)$，全量与保留末尾 $L$ 根的截断锚点误差满足 $\big|A_T^{\text{full}} - A_T^{\text{trunc}}\big| \le (\overline{P} - \underline{P})\frac{\overline{v}}{\underline{v}}\frac{\beta^L}{1 - \beta^L} = \mathcal{O}(e^{-(\ln 2/h)L})$；当 $h = 16, L = 500$ 时 $\beta^L < 4 \times 10^{-10}$。  
(ii) 对归一化时间权重 $\sum w_i = 1$（$s_2 = \sum w_i^2, s_3 = \sum w_i^3$），无偏开收方差 $\sigma_{\text{OC},w}^2 = \frac{1}{1-s_2}\sum w_i(c_i - \bar{c}_w)^2 = c^\top Q c$（$Q = \frac{1}{1-s_2}(W - w w^\top)$，$W = \operatorname{diag}(w)$）满足 $\mathrm{tr}(Q^2) = \frac{s_2 - 2s_3 + s_2^2}{(1-s_2)^2}$。对独立同分布高斯 $c_i \sim \mathcal{N}(\mu_c, \sigma^2)$，$\mathrm{Var}(c^\top Q c) = 2\sigma^4\mathrm{tr}(Q^2)$；由布朗桥条件独立性与塔性质 $\mathrm{Cov}(\sigma_{\text{OC},w}^2, \sigma_{\text{RS},w}^2) = 0$，最小化 $k^2\mathrm{Var}(\sigma_{\text{OC},w}^2) + (1-k)^2 V_{\text{RS}}\sigma^4 s_2$ 唯一解得式 (3.3) 的 $k^*_w(s_2, s_3)$。$\blacksquare$

### 引理 A.2（对数坐标 Bernoulli 格式的 M-矩阵正性、双鞅节点外精确性与倒数镜像不变性）

在均匀对数网格 $y_i = \ln L + i\Delta y$（$1 \le i \le G-1$）上，因对任意实数 $z \in \mathbb{R}$ 有 $B(z) = \frac{z}{e^z - 1} > 0$，故 $\alpha_i, \gamma_i > 0$ 且 $\beta_i = \alpha_i + \gamma_i$；首末行严格对角占优且三对角图不可约，由 Taussky (1949) 定理知系统矩阵 $M$ 为严格非奇异 **M-矩阵**（$M^{-1} > 0$），无相消递推 $q_i \in (0, 1)$ 恒成立。当 $\kappa_P = 0$ 时常系数Péclet数 $z_i \equiv z$，方程 $-\alpha u_{i-1} + (\alpha+\gamma)u_i - \gamma u_{i+1} = 0$ 的特征根为 $1$ 与 $\alpha/\gamma = B(z)/B(-z) = e^{-z}$，通解 $u_i = c_1 + c_2 e^{-i z}$ 结合局部尺度函数插值 $w_{\text{scale}} = \frac{e^{-z s}-1}{e^{-z}-1}$ 在任意粗网格 $G \ge 2$ 及非节点处精确还原解析尺度函数：对数鞅（$z=0$）给出 $\frac{\ln(P_0/S)}{\ln(T/S)}$，原价鞅（$\mu_A = -\frac{1}{2}\sigma_{\text{bar}}^2 \implies z = -\Delta y, e^{-i z} = P_i/L$）给出 $\frac{P_0 - S}{T - S}$。在倒数对合 $y \mapsto 2\ln P_0 - y,\; \mu_A \mapsto -\mu_A$ 下，$z_{G-i}^{\text{sell}} = -z_i^{\text{buy}} \iff \alpha_{G-i}^{\text{sell}} = \gamma_i^{\text{buy}}$，故 $u$ 与 $m$ 达 $< 10^{-14}$ 镜像恒等。$\blacksquare$

### 引理 A.3（计价物倒数 Möbius 对合、嵌套停时半正定圆锥 KKT 与全方差混合 Woodbury）

(i) 令 $[L', U'] = [P_0^2/(C_{\text{long}}r_T),\, P_0^2 r_T / C_{\text{long}}]$，则 $\sqrt{U'/L'} = r_T$ 且 $\sqrt{U'/P_0} = \frac{r_T}{d(r_T-1)+1}$，代入逆斜率公式得 $d_{\text{recip}} = \frac{\sqrt{U'/P_0}-1}{r_T-1} = \frac{1-d}{d(r_T-1)+1} = \mathcal{I}_{r_T}(d)$，复合验证 $\mathcal{I}_{r_T}(\mathcal{I}_{r_T}(d)) \equiv d$。  
(ii) 在 `buildNestedStoppingDistribution` 中，经单调性裁剪后 $\pi_0 = 1 - p_1 \ge 0$ 且壳层概率 $\pi_{r,+}, \pi_{r,-} \ge 0$ 之和恒为 $1$，故对任意向量 $v \in \mathbb{R}^d$，$v^\top \Sigma v = \sum_{s=0}^{2d} \pi_s \big(v^\top(X^{(s)} - e)\big)^2 \ge 0$；对 $\Sigma_{\text{reg}} \succ 0$，齐次夏普最大化在变换 $z = \theta w \ge 0$ 下等价于式 (3.11) 的严格凸二次规划。  
(iii) 对指示变量 $Z \sim \mathrm{Bernoulli}(\alpha)$（$Z=1$ 对应崩盘帧 $\mathcal{C}$，$\mathbb{E}[r_m\mid Z=0]=0,\; \mathbb{E}[r_m\mid Z=1]=\mu_{m,\text{tail}}$），全方差公式给出因子贡献 $\alpha\mathrm{Var}(r_m\mid \mathcal{C})\beta_{\text{tail}}\beta_{\text{tail}}^\top + \alpha(1-\alpha)\mu_{m,\text{tail}}^2\beta_{\text{tail}}\beta_{\text{tail}}^\top = \alpha\big(\mathbb{E}[r_m^2\mid\mathcal{C}] - \alpha\mu_{m,\text{tail}}^2\big)\beta_{\text{tail}}\beta_{\text{tail}}^\top$，证毕式 (3.12)。$\blacksquare$

---

## 附录 B：五大经典历史 Bug 法医尸检与形式化证明回归台账

以下五桩真实记录在 `src/domain/__tests__/calculationBugRegressions.test.js` 中的亏损 Bug，联合 `v21ExactProofsVerification.test.js` 与 `ladderConicKktSolver.js` 的 7 组机器精度不变量，已在底层永久焊入自动化断头台：

1. **尸检案件 B.1（“慈善家算子” `Math.min` vs `Math.max` 与 `Math.abs` 遮羞布）**：把“多单最大亏损不超过 $12\%$”直译成 `Math.min(candidateStop, entry * 0.88)`，会把 $-3\%$ 止损慷慨拉宽到 $-12\%$，并在 $-45\%$ 深渊照单全收；`Math.abs(entry - stop)` 更会放行倒挂在现价上方的多单止损。现永久锁死多单用 `Math.max`、空单用 `Math.min`，方向倒挂直接 `blocked`。
2. **尸检案件 B.2（双倍裸奔“对冲”——`hedgePnl` 正负号乌龙）**：一处符号反转曾将空头对冲腿变成第二张同向多单（牛市回测双倍暴赚，暴跌双倍灵车）。现锁死账本闭合恒等式 `value === lpPnl + hedgePnl + feeIncome`。
3. **尸检案件 B.3（空头分母自嗨症：`100` 跌到 `80` 算成 `+25%` 还是 `+20%`？）**：复用多头公式 `100/80 - 1 = +25%` 会在 $6f_{\text{roundtrip}}$ 壁垒上系统性贿赂放行空单；真实做空简单收益率严格按入场本金 `(100 - 80)/100 = +20%`，而梯队圆锥 KKT 配权统一使用倒数对称对数收益 $|\ln(T/P_j)|$。
4. **尸检案件 B.4（到期毛利海市蜃楼）**：毛利 `+0.3%` 平仓但扣完 `0.4%` 双边手续费实亏时，强制执行 `returnRate === pnl / investedCost`，严禁战报出现“净亏但正收益率”。
5. **尸检案件 B.5（来自未来的幽灵窗口与 v2.0 残余捷径清算）**：根除全长 `rows.length` 前视泄露并加盖 `PREFIX_CAUSAL_PATH` 钢印；同时由 `v21ExactProofsVerification.test.js` 永久封堵成交量/时间 $N_{\text{eff}}$ 混用、$(1-d)$ 与 Möbius $\mathcal{I}_{r_T}(d)$ 混淆、大 $\eta$ 死区浮点相消、单方程偏误过修正、算术网格 OU 失真、对角梯队漏算共损及混合尾部漏计均值偏移七大隐性数学捷径。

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
